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
        // `pares.x` filtra as linhas de dentro, não o material.
        eq: (c: string, v: unknown) =>
          c.startsWith("pares.")
            ? ((data = data.map((l) => ({
                ...l,
                pares: ((l.pares as Linha[] | undefined) ?? []).filter((p) => p[c.slice(6)] === v),
              }))),
              q)
            : filtra((l) => l[c] === v),
        is: (c: string, v: unknown) => filtra((l) => (l[c] ?? null) === v),
        in: (c: string, v: unknown[]) => filtra((l) => v.includes(l[c])),
        not: (c: string, op: string, v: unknown) =>
          filtra((l) =>
            op === "in" ? !String(v).slice(1, -1).split(",").includes(String(l[c])) : (l[c] ?? null) !== v,
          ),
        limit: (n: number, de?: { referencedTable?: string }) =>
          de?.referencedTable ? q : ((data = data.slice(0, n)), q),
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data, error: null }).then(ok),
      };
      return q;
    },
  } as unknown as SupabaseClient;
}

const PRONTO: Record<string, Linha> = {
  ai_provider_credentials: { organization_id: "org", is_active: true, provider: "openai", validated_at: "2026" },
  ai_budgets: { organization_id: "org", enforcement_mode: "block" },
  ai_knowledge_sources: { id: "m1", organization_id: "org", is_active: true, source_type: "faq", chunks_count: 3 },
  channel_sessions: { organization_id: "org", status: "WORKING", provider: "waha", metadata: {} },
  ai_agents: { organization_id: "org", published_version_id: "v1", versao: { knowledge_source_ids: ["m1"] } },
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

  it("dá para fechar na ordem: o material só conta num agente publicado, que pede número", () => {
    const ordem = PRIMEIROS_PASSOS.map((p) => p.id);
    expect(ordem.indexOf("whatsapp")).toBeLessThan(ordem.indexOf("agente"));
    expect(ordem.indexOf("agente")).toBeLessThan(ordem.indexOf("conhecimento"));
    expect(ordem.indexOf("conhecimento")).toBeLessThan(ordem.indexOf("liberar"));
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
    ["conhecimento", "ai_knowledge_sources", { is_active: false }],
    ["conhecimento", "ai_agents", { versao: { knowledge_source_ids: [] } }],
    ["conhecimento", "ai_agents", { paused_at: "2026" }],
    ["whatsapp", "channel_sessions", { provider: "webchat" }],
    ["whatsapp", "channel_sessions", { status: "FAILED" }],
    ["liberar", "channel_sessions", { metadata: { ai_gate: "allowlist" } }],
    ["agente", "ai_agents", { paused_at: "2026" }],
    ["agente", "ai_agents", { published_version_id: null }],
    ["equipe", "user_organizations", { revoked_at: "2026" }],
  ] as const)("%s não fica pronto com %s em %o", async (passo, tabela, troca) => {
    expect((await conferir(tabela, troca))[passo]).toBe(false);
  });

  describe("material sem preparo, no modo Leitura direta", () => {
    const faq = { ...PRONTO.ai_knowledge_sources, chunks_count: 0 };
    const comPar = { ...faq, pares: [{ id: "p1", organization_id: "org" }] };
    const arquivo = {
      ...faq,
      source_type: "document",
      source_metadata: { blob_path: "org/11111111-1111-4111-8111-111111111111.pdf" },
    };
    const leDireto = { ...PRONTO.ai_agents, config: { knowledge_mode: "leitura_direta" } };
    const conhecimento = async (material: Linha, agente: Linha | "erro") =>
      (
        await conferirPrimeirosPassos(
          banco({ ai_knowledge_sources: [material], ai_agents: agente === "erro" ? "erro" : [agente] }),
          "org",
        )
      ).conhecimento;

    it("conta quando um agente no ar lê o material", async () => {
      expect(await conhecimento(comPar, leDireto)).toBe(true);
      expect(await conhecimento(arquivo, leDireto)).toBe(true);
    });

    it.each([
      ["FAQ sem nenhum par", faq, leDireto],
      ["par de outra empresa", { ...faq, pares: [{ id: "p1", organization_id: "outra" }] }, leDireto],
      ["arquivo que falhou no preparo", { ...arquivo, last_index_status: "failed" }, leDireto],
      ["agente no modo de busca", comPar, { ...leDireto, config: {} }],
      ["material que o agente não lê", comPar, { ...leDireto, versao: { knowledge_source_ids: ["m2"] } }],
      ["agente em rascunho", comPar, { ...leDireto, published_version_id: null, versao: null }],
    ] as [string, Linha, Linha][])("não conta com %s", async (_caso, material, agente) => {
      expect(await conhecimento(material, agente)).toBe(false);
    });

    it("sem conseguir ler os agentes, não diz que falta fazer", async () => {
      expect(await conhecimento(comPar, "erro")).toBeNull();
    });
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
