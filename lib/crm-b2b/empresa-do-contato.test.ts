/** SempreCRM: empresa do contato, vínculo direto e histórico da empresa. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import type { HandlerCtx } from "@/lib/api/handlers/types";
import { audit } from "@/lib/audit";
import {
  empresasDoContatoHandler,
  historicoDaEmpresaHandler,
  TETO_DE_COLEGAS,
  TETO_DO_HISTORICO,
  vincularContatoAEmpresaHandler,
} from "./empresa-do-contato";

type Linha = Record<string, unknown>;

/** Banco de mentira: filtra, ordena e corta de verdade; `falha` derruba uma tabela. */
function banco(tabelas: Record<string, Linha[]>, falha?: string): SupabaseClient {
  return {
    from: (tabela: string) => {
      const filtros: Array<(l: Linha) => boolean> = [];
      const ordens: Array<[string, boolean]> = [];
      let teto = Infinity;
      let patch: Linha | null = null;
      const error = tabela === falha ? { message: "caiu" } : null;
      const linhas = () => {
        const achadas = (tabelas[tabela] ?? []).filter((l) => filtros.every((f) => f(l)));
        if (patch) achadas.forEach((l) => Object.assign(l, patch));
        for (const [c, asc] of [...ordens].reverse())
          achadas.sort((a, b) => String(a[c] ?? "").localeCompare(String(b[c] ?? "")) * (asc ? 1 : -1));
        return achadas.slice(0, teto);
      };
      const q = {
        select: () => q,
        update: (p: Linha) => ((patch = p), q),
        eq: (c: string, v: unknown) => (filtros.push((l) => l[c] === v), q),
        is: (c: string, v: unknown) => (filtros.push((l) => (l[c] ?? null) === v), q),
        in: (c: string, v: unknown[]) => (filtros.push((l) => v.includes(l[c])), q),
        order: (c: string, o: { ascending: boolean }) => (ordens.push([c, o.ascending]), q),
        limit: (n: number) => ((teto = n), q),
        maybeSingle: async () => ({ data: error ? null : (linhas()[0] ?? null), error }),
        then: (ok: (x: unknown) => unknown) => ok({ data: error ? null : linhas(), error }),
      };
      return q;
    },
  } as unknown as SupabaseClient;
}

const ctx = {
  organization_id: "org-a",
  actor: { type: "user", id: "u" },
  requestId: "r",
} as unknown as HandlerCtx;

const contato = (id: string, extra: Linha = {}): Linha => ({
  id,
  organization_id: "org-a",
  name: id,
  display_name: null,
  phone_number: null,
  company_id: null,
  person_id: null,
  is_anonymized: false,
  is_personal: false,
  is_merged_into: null,
  ...extra,
});
const empresa = (id: string, org = "org-a"): Linha => ({
  id,
  organization_id: org,
  trade_name: `Empresa ${id}`,
  legal_name: null,
  cnpj: null,
});
const vinculo = (company_id: string, person_id: string, extra: Linha = {}): Linha => ({
  id: `${company_id}-${person_id}`,
  organization_id: "org-a",
  company_id,
  person_id,
  job_title: null,
  is_decision_maker: false,
  is_primary: false,
  created_at: "2026-01-01",
  ...extra,
});

beforeEach(() => vi.mocked(audit).mockClear());

describe("empresas do contato", () => {
  it("a direta vem primeiro, a da pessoa traz o cargo, e nenhuma se repete", async () => {
    const db = banco({
      companies: [empresa("e1"), empresa("e2")],
      contacts: [contato("maria", { company_id: "e2", person_id: "p1" })],
      company_people: [vinculo("e1", "p1", { job_title: "Compras" }), vinculo("e2", "p1")],
    });
    const { empresas } = await empresasDoContatoHandler(db, ctx, "maria");
    expect(empresas.map((e) => [e.id, e.direta, e.job_title])).toEqual([
      ["e2", true, null],
      ["e1", false, "Compras"],
    ]);
  });

  it("colegas: diretos e por pessoa, sem o próprio, sem escondidos, com teto e total", async () => {
    const db = banco({
      companies: [empresa("e1")],
      contacts: [
        contato("maria", { company_id: "e1" }),
        contato("joao", { person_id: "p2" }),
        contato("anonimo", { company_id: "e1", is_anonymized: true }),
        contato("pessoal", { company_id: "e1", is_personal: true }),
        contato("fundido", { company_id: "e1", is_merged_into: "maria" }),
        contato("de-outra-org", { company_id: "e1", organization_id: "org-b" }),
        ...Array.from({ length: 6 }, (_, i) => contato(`c${i}`, { company_id: "e1" })),
      ],
      company_people: [vinculo("e1", "p2", { job_title: "Financeiro" })],
    });
    const [e] = (await empresasDoContatoHandler(db, ctx, "maria")).empresas;
    expect(e!.total_de_colegas).toBe(7);
    expect(e!.colegas).toHaveLength(TETO_DE_COLEGAS);
  });

  it("contato anonimizado não mostra empresa; contato de outra organização é 404", async () => {
    const db = banco({
      companies: [empresa("e1")],
      contacts: [
        contato("anonimo", { company_id: "e1", is_anonymized: true }),
        contato("alheio", { organization_id: "org-b" }),
      ],
    });
    expect((await empresasDoContatoHandler(db, ctx, "anonimo")).empresas).toEqual([]);
    await expect(empresasDoContatoHandler(db, ctx, "alheio")).rejects.toMatchObject({ status: 404 });
  });
});

describe("vínculo direto", () => {
  it("liga, troca e desliga, com auditoria; repetir a mesma empresa não grava de novo", async () => {
    const maria = contato("maria");
    const db = banco({ companies: [empresa("e1"), empresa("e2")], contacts: [maria] });
    for (const id of ["e1", "e2", null]) {
      await vincularContatoAEmpresaHandler(db, ctx, "u", "maria", id);
      expect(maria.company_id).toBe(id);
    }
    await vincularContatoAEmpresaHandler(db, ctx, "u", "maria", null);
    expect(audit).toHaveBeenCalledTimes(3);
  });

  it("recusa empresa de outra organização e contato anonimizado, sem gravar", async () => {
    const maria = contato("maria");
    const db = banco({
      companies: [empresa("alheia", "org-b"), empresa("e1")],
      contacts: [maria, contato("anonimo", { is_anonymized: true })],
    });
    await expect(
      vincularContatoAEmpresaHandler(db, ctx, "u", "maria", "alheia"),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      vincularContatoAEmpresaHandler(db, ctx, "u", "anonimo", "e1"),
    ).rejects.toMatchObject({ status: 422 });
    expect(maria.company_id).toBeNull();
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("histórico da empresa", () => {
  const conversa = (id: string, contact_id: string, last_message_at: string | null, org = "org-a") => ({
    id,
    contact_id,
    organization_id: org,
    status: "open",
    last_message_at,
    last_message_preview: null,
  });

  it("junta as conversas de todos os contatos, da mais recente para a mais antiga", async () => {
    // 150 pessoas: passa de um lote de ids, e a ordem tem de valer entre lotes.
    const pessoas = Array.from({ length: 150 }, (_, i) => `p${i}`);
    const db = banco({
      companies: [empresa("e1")],
      company_people: pessoas.map((p) => vinculo("e1", p)),
      contacts: [
        ...pessoas.map((p) => contato(`c-${p}`, { person_id: p })),
        contato("de-fora"),
      ],
      conversations: [
        ...pessoas.map((p, i) => conversa(`v${i}`, `c-${p}`, `2026-01-01T00:${String(i).padStart(3, "0")}`)),
        conversa("sem-data", "c-p0", null),
        conversa("de-fora", "de-fora", "2026-12-01"),
        conversa("de-outra-org", "c-p0", "2026-12-02", "org-b"),
      ],
      crm_leads: [
        {
          id: "n1",
          contact_id: "c-p1",
          organization_id: "org-a",
          status: "open",
          updated_at: "2026-01-01",
          crm_stages: { name: "Proposta" },
        },
      ],
    });
    const r = await historicoDaEmpresaHandler(db, ctx, "e1");
    expect(r.conversas).toHaveLength(TETO_DO_HISTORICO);
    expect(r.conversas.slice(0, 2).map((c) => c.id)).toEqual(["v149", "v148"]);
    expect(r.negocios[0]).toMatchObject({ id: "n1", etapa: "Proposta", contato: { id: "c-p1" } });
  });

  it("falha de leitura sobe como erro, nunca como lista vazia", async () => {
    const db = banco(
      { companies: [empresa("e1")], contacts: [contato("maria", { company_id: "e1" })] },
      "conversations",
    );
    await expect(historicoDaEmpresaHandler(db, ctx, "e1")).rejects.toMatchObject({ status: 500 });
  });
});
