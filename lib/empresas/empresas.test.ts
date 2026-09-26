import { describe, expect, it, vi } from "vitest";

import { cnpjValido, formatarCnpj, soDigitosCnpj } from "./cnpj";
import { consultarCnpj, mapearRespostaBrasilApi } from "./brasil-api";
import { companyCreateSchema, companyListQuerySchema, companyPatchSchema } from "./schemas";

// CNPJ público de exemplo com dígitos corretos (Banco do Brasil S.A.).
const CNPJ_OK = "00000000000191";

describe("CNPJ", () => {
  it("normaliza, valida o dígito verificador e formata", () => {
    expect(soDigitosCnpj("00.000.000/0001-91")).toBe(CNPJ_OK);
    expect(cnpjValido("00.000.000/0001-91")).toBe(true);
    expect(cnpjValido("00.000.000/0001-92")).toBe(false);
    expect(cnpjValido("11111111111111")).toBe(false);
    expect(cnpjValido("123")).toBe(false);
    expect(formatarCnpj(CNPJ_OK)).toBe("00.000.000/0001-91");
    expect(formatarCnpj("123")).toBe("123");
  });
});

describe("BrasilAPI", () => {
  it("mapeia a resposta nas colunas do cadastro", () => {
    const dados = mapearRespostaBrasilApi(
      {
        razao_social: "BANCO DO BRASIL SA",
        nome_fantasia: "DIRECAO GERAL",
        email: "Contato@BB.com.br",
        ddd_telefone_1: "6134939002",
        descricao_tipo_de_logradouro: "QUADRA",
        logradouro: "SAUN QUADRA 5 LOTE B",
        numero: "S/N",
        complemento: "ANDAR 1 A 16",
        bairro: "ASA NORTE",
        municipio: "BRASILIA",
        uf: "df",
        cep: "70040-912",
        cnae_fiscal_descricao: "Bancos múltiplos, com carteira comercial",
        descricao_situacao_cadastral: "ATIVA",
      },
      CNPJ_OK,
    );
    expect(dados).toEqual({
      cnpj: CNPJ_OK,
      name: "BANCO DO BRASIL SA",
      trade_name: "DIRECAO GERAL",
      email: "contato@bb.com.br",
      phone: "6134939002",
      address_line: "QUADRA SAUN QUADRA 5 LOTE B, S/N, ANDAR 1 A 16, ASA NORTE",
      city: "BRASILIA",
      state: "DF",
      postal_code: "70040912",
      main_activity: "Bancos múltiplos, com carteira comercial",
      situacao: "ATIVA",
    });
  });

  it("sem razão social usa o CNPJ como nome e campos vazios viram null", () => {
    const d = mapearRespostaBrasilApi({ nome_fantasia: "  ", email: "" }, CNPJ_OK);
    expect(d.name).toBe(CNPJ_OK);
    expect(d.trade_name).toBeNull();
    expect(d.email).toBeNull();
    expect(d.phone).toBeNull();
  });

  it("404 vira nao_encontrado; erro de rede e 5xx viram indisponivel", async () => {
    const f404 = vi.fn(async () => new Response("{}", { status: 404 }));
    expect(await consultarCnpj(CNPJ_OK, f404 as unknown as typeof fetch)).toEqual({
      ok: false,
      motivo: "nao_encontrado",
    });
    const f500 = vi.fn(async () => new Response("{}", { status: 503 }));
    expect((await consultarCnpj(CNPJ_OK, f500 as unknown as typeof fetch)).ok).toBe(false);
    const fRede = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await consultarCnpj(CNPJ_OK, fRede as unknown as typeof fetch)).toEqual({
      ok: false,
      motivo: "indisponivel",
    });
  });

  it("chama o host fixo só com os dígitos", async () => {
    const f = vi.fn(async (_url: string) => new Response(JSON.stringify({ razao_social: "X" }), { status: 200 }));
    const r = await consultarCnpj("00.000.000/0001-91", f as unknown as typeof fetch);
    expect(r.ok).toBe(true);
    expect(f.mock.calls[0]?.[0]).toBe(`https://brasilapi.com.br/api/cnpj/v1/${CNPJ_OK}`);
  });

  it("manda User-Agent (sem ele a BrasilAPI responde 403)", async () => {
    const f = vi.fn(async (_url: string, _init?: RequestInit) => new Response("{}", { status: 200 }));
    await consultarCnpj(CNPJ_OK, f as unknown as typeof fetch);
    const headers = (f.mock.calls[0]?.[1]?.headers ?? {}) as Record<string, string>;
    expect(headers["user-agent"]).toMatch(/SempreCRM/);
  });
});

describe("schemas", () => {
  it("cria com CNPJ mascarado guardando só dígitos; vazios viram null", () => {
    const v = companyCreateSchema.parse({
      name: "  Padaria Pão Quente  ",
      cnpj: "00.000.000/0001-91",
      email: "Vendas@Padaria.com",
      trade_name: "",
    });
    expect(v).toMatchObject({
      name: "Padaria Pão Quente",
      cnpj: CNPJ_OK,
      email: "vendas@padaria.com",
      trade_name: null,
      source: "manual",
    });
  });

  it("recusa CNPJ com dígito errado, nome vazio e e-mail torto", () => {
    expect(companyCreateSchema.safeParse({ name: "X", cnpj: "00.000.000/0001-92" }).success).toBe(false);
    expect(companyCreateSchema.safeParse({ name: "   " }).success).toBe(false);
    expect(companyCreateSchema.safeParse({ name: "X", email: "sem-arroba" }).success).toBe(false);
  });

  it("CNPJ vazio é 'sem CNPJ'", () => {
    expect(companyCreateSchema.parse({ name: "X", cnpj: "" }).cnpj).toBeNull();
  });

  it("patch exige ao menos um campo", () => {
    expect(companyPatchSchema.safeParse({}).success).toBe(false);
    expect(companyPatchSchema.parse({ city: "Ilhéus" })).toEqual({ city: "Ilhéus" });
  });

  it("lista: limite e deslocamento com teto", () => {
    expect(companyListQuerySchema.parse({})).toEqual({ limit: 50, offset: 0 });
    expect(companyListQuerySchema.safeParse({ limit: "500" }).success).toBe(false);
  });
});
