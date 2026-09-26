/**
 * As fontes públicas de CNPJ e CEP (SempreCRM, empresas-clientes): a ordem de
 * reserva, o "não encontrado" que só vale quando nenhuma fonte acha, e o
 * mapeamento de cada formato para as colunas do cadastro.
 */
import { describe, expect, it, vi } from "vitest";

import { consultarCnpj, mapearRespostaCnpjWs, mapearRespostaReceitaWs } from "./brasil-api";
import { cepValido, consultarCep, formatarCep, linhaDoEndereco } from "./cep";
import { companyCreateSchema } from "./schemas";

const CNPJ = "00000000000191";

function porHost(respostas: Record<string, () => Response | Promise<Response>>) {
  return vi.fn(async (url: string) => {
    const host = new URL(url).host;
    const r = respostas[host];
    if (!r) throw new TypeError(`host inesperado ${host}`);
    return r();
  });
}

const json = (corpo: unknown, status = 200) => () => new Response(JSON.stringify(corpo), { status });

describe("CNPJ — três fontes em reserva", () => {
  it("BrasilAPI fora do ar: a CNPJ.ws responde", async () => {
    const f = porHost({
      "brasilapi.com.br": json({}, 503),
      "publica.cnpj.ws": json({
        razao_social: "EMPRESA NOVA LTDA",
        estabelecimento: { cidade: { nome: "Campinas" }, estado: { sigla: "sp" }, cep: "13010000" },
      }),
    });
    const r = await consultarCnpj(CNPJ, f as unknown as typeof fetch);
    expect(r).toMatchObject({ ok: true, dados: { name: "EMPRESA NOVA LTDA", city: "Campinas", state: "SP" } });
  });

  it("empresa nova que a BrasilAPI ainda não tem: a próxima fonte acha", async () => {
    const f = porHost({
      "brasilapi.com.br": json({}, 404),
      "publica.cnpj.ws": json({}, 429),
      "receitaws.com.br": json({ status: "OK", nome: "ABERTA ONTEM ME", uf: "RJ" }),
    });
    const r = await consultarCnpj(CNPJ, f as unknown as typeof fetch);
    expect(r).toMatchObject({ ok: true, dados: { name: "ABERTA ONTEM ME", state: "RJ" } });
    expect(f).toHaveBeenCalledTimes(3);
  });

  it("nenhuma acha: nao_encontrado (ReceitaWS responde 200 com status ERROR)", async () => {
    const f = porHost({
      "brasilapi.com.br": json({}, 404),
      "publica.cnpj.ws": json({}, 404),
      "receitaws.com.br": json({ status: "ERROR", message: "CNPJ inválido" }),
    });
    expect(await consultarCnpj(CNPJ, f as unknown as typeof fetch)).toEqual({ ok: false, motivo: "nao_encontrado" });
  });

  it("todas fora do ar: indisponivel", async () => {
    const f = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await consultarCnpj(CNPJ, f as unknown as typeof fetch)).toEqual({ ok: false, motivo: "indisponivel" });
  });

  it("a primeira que acha encerra a busca", async () => {
    const f = porHost({ "brasilapi.com.br": json({ razao_social: "X" }) });
    await consultarCnpj(CNPJ, f as unknown as typeof fetch);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("CNPJ.ws: telefone junta DDD e número; complemento sem espaços sobrando", () => {
    const d = mapearRespostaCnpjWs(
      {
        razao_social: "BANCO DO BRASIL SA",
        estabelecimento: {
          nome_fantasia: "DIRECAO GERAL",
          tipo_logradouro: "QUADRA",
          logradouro: "SAUN QUADRA 5",
          numero: "SN",
          complemento: "ANDAR   T I",
          bairro: "ASA NORTE",
          cep: "70040912",
          ddd1: "61",
          telefone1: "34939002",
          email: "SECEX@BB.COM.BR",
          cidade: { nome: "Brasília" },
          estado: { sigla: "DF" },
          atividade_principal: { descricao: "Bancos múltiplos" },
        },
      },
      CNPJ,
    );
    expect(d).toMatchObject({
      name: "BANCO DO BRASIL SA",
      trade_name: "DIRECAO GERAL",
      phone: "6134939002",
      email: "secex@bb.com.br",
      address_line: "QUADRA SAUN QUADRA 5, SN, ANDAR T I, ASA NORTE",
      city: "Brasília",
      state: "DF",
      postal_code: "70040912",
      main_activity: "Bancos múltiplos",
    });
  });

  it("ReceitaWS: CEP e telefone mascarados viram dígitos; só o primeiro telefone", () => {
    const d = mapearRespostaReceitaWs(
      {
        status: "OK",
        nome: "X LTDA",
        cep: "70.040-912",
        telefone: "(61) 3493-9002 / (61) 3493-1234",
        atividade_principal: [{ text: "Comércio" }],
      },
      CNPJ,
    );
    expect(d).toMatchObject({ postal_code: "70040912", phone: "6134939002", main_activity: "Comércio" });
  });
});

describe("CEP", () => {
  it("ViaCEP preenche rua, bairro, cidade e UF", async () => {
    const f = porHost({
      "viacep.com.br": json({ logradouro: "Avenida Paulista", bairro: "Bela Vista", localidade: "São Paulo", uf: "sp" }),
    });
    const r = await consultarCep("01310-100", f as unknown as typeof fetch);
    expect(r).toEqual({
      ok: true,
      dados: { postal_code: "01310100", street: "Avenida Paulista", neighborhood: "Bela Vista", city: "São Paulo", state: "SP" },
    });
    expect(f.mock.calls[0]?.[0]).toBe("https://viacep.com.br/ws/01310100/json/");
  });

  it("CEP que não existe (ViaCEP erro: true) não pergunta a outra fonte", async () => {
    const f = porHost({ "viacep.com.br": json({ erro: "true" }) });
    expect(await consultarCep("99999999", f as unknown as typeof fetch)).toEqual({ ok: false, motivo: "nao_encontrado" });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("ViaCEP fora do ar: a BrasilAPI responde", async () => {
    const f = porHost({
      "viacep.com.br": json({}, 502),
      "brasilapi.com.br": json({ street: "Rua X", neighborhood: "Centro", city: "Curitiba", state: "PR" }),
    });
    const r = await consultarCep("80010000", f as unknown as typeof fetch);
    expect(r).toMatchObject({ ok: true, dados: { street: "Rua X", city: "Curitiba", state: "PR" } });
  });

  it("CEP com menos de 8 dígitos nem consulta", async () => {
    const f = vi.fn();
    expect(await consultarCep("0131", f as unknown as typeof fetch)).toEqual({ ok: false, motivo: "nao_encontrado" });
    expect(f).not.toHaveBeenCalled();
  });

  it("formatação, validação e linha do endereço", () => {
    expect(formatarCep("01310100")).toBe("01310-100");
    expect(cepValido("01310-100")).toBe(true);
    expect(cepValido("1310-100")).toBe(false);
    expect(linhaDoEndereco({ street: "Avenida Paulista", neighborhood: "Bela Vista" })).toBe("Avenida Paulista, Bela Vista");
    expect(linhaDoEndereco({ street: null, neighborhood: "Centro" })).toBe("Centro");
  });

  it("o cadastro guarda o CEP só com dígitos e recusa CEP incompleto; UF em maiúsculas", () => {
    const v = companyCreateSchema.parse({ name: "X", postal_code: "01310-100", state: "sp" });
    expect(v.postal_code).toBe("01310100");
    expect(v.state).toBe("SP");
    expect(companyCreateSchema.safeParse({ name: "X", postal_code: "0131" }).success).toBe(false);
  });
});
