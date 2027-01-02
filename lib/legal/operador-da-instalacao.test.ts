/** Nos Termos, a outra parte é quem opera o servidor — nunca a empresa do próprio leitor. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const config: Record<string, string> = {};
vi.mock("@/lib/instalacao/config", () => ({
  valorDaInstalacao: async (chave: string) => ({ valor: config[chave] ?? null }),
}));
vi.mock("@/lib/branding/saida", () => ({ marcaDaSaida: async () => ({ nome: "Marca da Revenda" }) }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: async () => ({ id: "u" }),
  orgAtivaSemPortao: async () => ({ orgId: "o" }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const q = {
      select: () => q,
      eq: () => q,
      maybeSingle: async () => ({
        data: { display_name: "Padaria", legal_name: "Padaria ME", cnpj: "11", dpo_email: "dpo@padaria.test" },
        error: null,
      }),
    };
    return { from: () => q };
  },
}));

import { nomeDaEmpresa, resolverOperador } from "@/lib/legal/operador";

describe("resolverOperador", () => {
  beforeEach(() => Object.keys(config).forEach((k) => delete config[k]));

  it("separa quem opera o servidor da empresa que usa o sistema", async () => {
    Object.assign(config, {
      OPERADOR_RAZAO_SOCIAL: "Revenda Ltda",
      OPERADOR_CNPJ: "22",
      SUPPORT_EMAIL: "suporte@revenda.test",
    });
    const op = await resolverOperador();
    expect(op.instalacao).toEqual({ nome: "Revenda Ltda", cnpj: "22", contato: "suporte@revenda.test" });
    expect(nomeDaEmpresa(op)).toBe("Padaria ME");
    expect(op.dpoEmail).toBe("dpo@padaria.test");
  });

  it("sem nada cadastrado, o operador é o nome do sistema e o contato da empresa não o substitui", async () => {
    expect((await resolverOperador()).instalacao).toEqual({ nome: "Marca da Revenda", cnpj: null, contato: null });
  });
});
