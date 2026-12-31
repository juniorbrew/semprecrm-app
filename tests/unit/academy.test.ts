import { readdirSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { AREAS_DO_ACADEMY, indiceDoAcademy, moduloDoAcademy } from "@/lib/academy/aulas";
import { filtrarAreas } from "@/lib/academy/filtro";
import { PRIMEIROS_PASSOS, conferirPrimeirosPassos } from "@/lib/academy/primeiros-passos";
import { DICIONARIO } from "@/lib/i18n/dicionario";
import { NAV_CATALOG } from "@/lib/navigation/catalogo";

const TELAS = new Set<string>(NAV_CATALOG.map((d) => d.href));

type Linha = Record<string, unknown>;

/** Banco de mentira que APLICA os filtros: tirar um deles da consulta reprova o teste. */
function banco(tabelas: Record<string, Linha[] | "erro">) {
  return {
    from(tabela: string) {
      const linhas = tabelas[tabela] ?? [];
      if (linhas === "erro") {
        const falha: unknown = new Proxy({}, {
          get: (_, p) =>
            p === "then"
              ? (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: { message: "x" } }).then(ok)
              : () => falha,
        });
        return falha;
      }
      let data = linhas;
      const filtra = (f: (l: Linha) => boolean) => ((data = data.filter(f)), q);
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => filtra((l) => l[c] === v),
        is: (c: string, v: unknown) => filtra((l) => (l[c] ?? null) === v),
        gt: (c: string, v: number) => filtra((l) => Number(l[c]) > v),
        in: (c: string, v: unknown[]) => filtra((l) => v.includes(l[c])),
        not: (c: string, op: string, v: unknown) =>
          filtra((l) =>
            op === "in" ? !String(v).slice(1, -1).split(",").includes(String(l[c])) : (l[c] ?? null) !== v,
          ),
        limit: (n: number) => ((data = data.slice(0, n)), q),
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data, error: null }).then(ok),
      };
      return q;
    },
  } as unknown as SupabaseClient;
}

const PRONTO: Record<string, Linha> = {
  ai_provider_credentials: { organization_id: "org", is_active: true, provider: "openai", validated_at: "2026" },
  ai_budgets: { organization_id: "org", enforcement_mode: "block" },
  ai_knowledge_sources: { organization_id: "org", is_active: true, chunks_count: 3 },
  channel_sessions: { organization_id: "org", status: "WORKING", provider: "waha", metadata: {} },
  ai_agents: { organization_id: "org", published_version_id: "v1" },
  user_organizations: { organization_id: "org", user_id: "u" },
};
/** Tudo pronto, com uma linha trocada. A equipe tem sempre um segundo membro igual ao primeiro. */
const conferir = (tabela?: string, troca?: Linha) =>
  conferirPrimeirosPassos(
    banco(
      Object.fromEntries(
        Object.entries(PRONTO).map(([t, l]) => {
          const linha = t === tabela ? { ...l, ...troca } : l;
          return [t, t === "user_organizations" ? [l, linha] : [linha]];
        }),
      ),
    ),
    "org",
  );

describe("as aulas do Academy", () => {
  it("todo módulo do curso está em uma área, menos os de quem mantém o servidor", () => {
    const noCurso = readdirSync("curso/licoes")
      .map((f) => f.replace(".json", ""))
      .filter((id) => !id.startsWith("admin-") && id !== "atualizacao");
    expect(AREAS_DO_ACADEMY.flatMap((a) => [...a.modulos]).sort()).toEqual(noCurso.sort());
  });

  it("não abre módulo fora da lista: o id vem da URL", async () => {
    expect(await moduloDoAcademy("admin-tenants")).toBeNull();
    expect(await moduloDoAcademy("../publicacao")).toBeNull();
  });

  it("toda aula ensina uma tela do menu", async () => {
    const fora = (await indiceDoAcademy()).flatMap((a) => a.modulos).filter((m) => !TELAS.has(m.tela));
    expect(fora.map((m) => m.id)).toEqual([]);
  });

  it("mostra as aulas das telas que a pessoa vê, e a busca ignora acento", async () => {
    const areas = await indiceDoAcademy();
    const ids = (busca: string, telas = TELAS) =>
      filtrarAreas(areas, telas, busca).flatMap((a) => a.modulos.map((m) => m.id));
    expect(ids("")).toHaveLength(AREAS_DO_ACADEMY.flatMap((a) => a.modulos).length);
    // Quem atende vê a Inbox e estuda a aula dela, embora o curso a tenha fotografado como administrador.
    expect(ids("", new Set(["/app/inbox"]))).toEqual(["inbox"]);
    expect(ids("orcamento")).toContain("uso-e-orcamento");
    expect(ids("xyzabc")).toEqual([]);
  });
});

describe("os primeiros passos", () => {
  it("levam a tela e aula que existem, e todo texto tem espanhol", async () => {
    for (const p of PRIMEIROS_PASSOS) {
      expect(TELAS.has(p.href), p.href).toBe(true);
      expect(await moduloDoAcademy(p.aula), p.aula).not.toBeNull();
      for (const texto of [p.titulo, p.motivo, p.abrir, ...p.como]) {
        expect(DICIONARIO[texto]?.es, texto).toBeTruthy();
      }
    }
    for (const a of AREAS_DO_ACADEMY) expect(DICIONARIO[a.titulo]?.es, a.titulo).toBeTruthy();
  });

  it("conta nova: nada pronto", async () => {
    const feitos = await conferirPrimeirosPassos(
      banco({ user_organizations: [PRONTO.user_organizations!] }),
      "org",
    );
    expect(Object.values(feitos).every((f) => f === false)).toBe(true);
  });

  it("tudo configurado: tudo pronto", async () => {
    expect(Object.values(await conferir()).every((f) => f === true)).toBe(true);
  });

  it.each([
    ["ia", "ai_provider_credentials", { provider: "elevenlabs" }],
    ["ia", "ai_provider_credentials", { provider: "typesafe" }],
    ["ia", "ai_provider_credentials", { validated_at: null }],
    ["limite", "ai_budgets", { enforcement_mode: "off" }],
    ["conhecimento", "ai_knowledge_sources", { chunks_count: 0 }],
    ["whatsapp", "channel_sessions", { provider: "webchat" }],
    ["whatsapp", "channel_sessions", { status: "FAILED" }],
    ["liberar", "channel_sessions", { metadata: { ai_gate: "allowlist" } }],
    ["agente", "ai_agents", { paused_at: "2026" }],
    ["agente", "ai_agents", { published_version_id: null }],
    ["equipe", "user_organizations", { revoked_at: "2026" }],
  ] as const)("%s não fica pronto com %s em %o", async (passo, tabela, troca) => {
    expect((await conferir(tabela, troca))[passo]).toBe(false);
  });

  it("nada de outra empresa conta", async () => {
    for (const tabela of Object.keys(PRONTO)) {
      const feitos = await conferir(tabela, { organization_id: "outra" });
      expect(Object.values(feitos).includes(false), tabela).toBe(true);
    }
  });

  it("leitura que falhou não vira \"falta fazer\"", async () => {
    const feitos = await conferirPrimeirosPassos(
      banco({ ai_provider_credentials: "erro", channel_sessions: "erro", ai_budgets: "erro" }),
      "org",
    );
    expect(feitos).toMatchObject({ ia: null, whatsapp: null, liberar: null, limite: null });
  });
});
