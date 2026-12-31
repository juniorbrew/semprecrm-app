/**
 * A empresa mostra também o contato ligado DIRETO a ela (`contacts.company_id`),
 * não só o que passa por uma pessoa.
 */
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { getCompanyHandler } from "./companies-handler";
import { getPersonHandler, listPeopleHandler } from "./people-handler";

type Linha = Record<string, unknown>;

function banco(tabelas: Record<string, Linha[]>): SupabaseClient {
  return {
    from: (tabela: string) => {
      const filtros: Array<(l: Linha) => boolean> = [];
      const linhas = () => (tabelas[tabela] ?? []).filter((l) => filtros.every((f) => f(l)));
      const query = {
        select: () => query,
        eq: (c: string, v: unknown) => (filtros.push((l) => l[c] === v), query),
        is: (c: string, v: unknown) => (filtros.push((l) => (l[c] ?? null) === v), query),
        in: (c: string, v: unknown[]) => (filtros.push((l) => v.includes(l[c])), query),
        not: (c: string) => (filtros.push((l) => l[c] != null), query),
        order: () => query,
        limit: () => query,
        maybeSingle: async () => ({ data: linhas()[0] ?? null, error: null }),
        then: (resolve: (x: unknown) => unknown) => resolve({ data: linhas(), error: null }),
      };
      return query;
    },
  } as unknown as SupabaseClient;
}

const ctx = { organization_id: "org-a", actor: { type: "user" } } as unknown as HandlerCtx;

const contato = (id: string, extra: Linha = {}): Linha => ({
  id,
  organization_id: "org-a",
  company_id: "emp",
  person_id: null,
  is_anonymized: false,
  is_personal: false,
  is_merged_into: null,
  ...extra,
});

describe("contatos ligados direto à empresa", () => {
  it("traz o direto, sem repetir o que já vem pela pessoa nem o escondido", async () => {
    const supabase = banco({
      companies: [{ id: "emp", organization_id: "org-a" }],
      company_people: [{ id: "v", organization_id: "org-a", company_id: "emp", person_id: "p1" }],
      contacts: [
        contato("direto"),
        contato("de-outra-pessoa", { person_id: "p2" }),
        contato("pela-pessoa", { person_id: "p1" }),
        contato("pessoal-da-pessoa", { person_id: "p1", is_personal: true }),
        contato("anonimizado", { is_anonymized: true }),
        contato("pessoal", { is_personal: true }),
        contato("fundido", { is_merged_into: "direto" }),
        contato("outra-empresa", { company_id: "x" }),
        contato("outra-org", { organization_id: "org-b" }),
      ],
    });
    const r = await getCompanyHandler(supabase, ctx, "emp");
    expect(r.direct_contacts.map((c) => c.id)).toEqual(["direto", "de-outra-pessoa"]);
    expect(r.contacts.map((c) => (c as Linha).id)).toEqual(["pela-pessoa"]);
  });

  it("a ficha e a lista de pessoas não mostram o contato pessoal dela", async () => {
    const supabase = banco({
      people: [{ id: "p1", organization_id: "org-a", full_name: "Ana", email: null }],
      contacts: [
        contato("comum", { person_id: "p1", email: "comum@x.com" }),
        contato("pessoal", { person_id: "p1", email: "pessoal@x.com", is_personal: true }),
      ],
    });
    const token = { ...ctx, actor: { type: "api_token" } } as unknown as HandlerCtx;
    const ficha = await getPersonHandler(supabase, token, "p1");
    expect(ficha.contacts.map((c) => c.id)).toEqual(["comum"]);
    const lista = JSON.stringify(await listPeopleHandler(supabase, token, { limit: 10 }));
    expect(lista).toContain("comum@x.com");
    expect(lista).not.toContain("pessoal@x.com");
  });
});
