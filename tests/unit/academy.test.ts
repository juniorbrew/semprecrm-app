import { readdirSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { AREAS_DO_ACADEMY, indiceDoAcademy, moduloDoAcademy } from "@/lib/academy/aulas";
import { filtrarAreas, podeEstudar } from "@/lib/academy/filtro";
import { PRIMEIROS_PASSOS, conferirPrimeirosPassos } from "@/lib/academy/primeiros-passos";
import { DICIONARIO } from "@/lib/i18n/dicionario";
import { NAV_CATALOG } from "@/lib/navigation/catalogo";

const TELAS = new Set<string>(NAV_CATALOG.map((d) => d.href));

/** Responde a cada tabela com o que o teste mandar; ausente = nenhuma linha. */
function banco(linhas: Record<string, unknown[] | "erro">) {
  return {
    from(tabela: string) {
      const r = linhas[tabela] ?? [];
      const resposta = r === "erro" ? { data: null, error: { message: "x" } } : { data: r, error: null };
      const q: unknown = new Proxy({}, {
        get: (_, p) =>
          p === "then"
            ? (ok: (v: unknown) => unknown) => Promise.resolve(resposta).then(ok)
            : () => q,
      });
      return q;
    },
  } as unknown as SupabaseClient;
}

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

  it("mostra só a tela que a pessoa vê e a aula do papel dela, e a busca ignora acento", async () => {
    const areas = await indiceDoAcademy();
    const ids = (role: "agent" | "admin", busca: string, telas = TELAS) =>
      filtrarAreas(areas, telas, (p) => podeEstudar(role, p), busca).flatMap((a) => a.modulos.map((m) => m.id));
    expect(ids("agent", "")).not.toContain("credenciais");
    expect(ids("admin", "")).toContain("credenciais");
    expect(ids("admin", "", new Set(["/app/kanban"]))).toEqual(["funis"]);
    expect(ids("admin", "orcamento")).toContain("uso-e-orcamento");
    expect(ids("admin", "xyzabc")).toEqual([]);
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
    const feitos = await conferirPrimeirosPassos(banco({ user_organizations: [{}] }), "org");
    expect(Object.values(feitos).every((f) => f === false)).toBe(true);
  });

  it("número em modo de teste está conectado, mas ainda não liberado", async () => {
    const teste = await conferirPrimeirosPassos(
      banco({ channel_sessions: [{ metadata: { ai_gate: "allowlist" } }] }),
      "org",
    );
    expect(teste).toMatchObject({ whatsapp: true, liberar: false });
    const aberto = await conferirPrimeirosPassos(banco({ channel_sessions: [{ metadata: {} }] }), "org");
    expect(aberto).toMatchObject({ whatsapp: true, liberar: true });
  });

  it("leitura que falhou não vira \"falta fazer\"", async () => {
    const feitos = await conferirPrimeirosPassos(
      banco({ ai_provider_credentials: "erro", channel_sessions: "erro", ai_budgets: "erro" }),
      "org",
    );
    expect(feitos).toMatchObject({ ia: null, whatsapp: null, liberar: null, limite: null });
  });
});
