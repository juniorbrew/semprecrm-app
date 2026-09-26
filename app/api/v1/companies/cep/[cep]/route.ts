/**
 * GET /api/v1/companies/cep/:cep — consulta o CEP (ViaCEP, com a BrasilAPI de
 * reserva) para preencher logradouro, bairro, cidade e UF do cadastro.
 *
 * SempreCRM (empresas-clientes). Só leitura: nada é gravado aqui.
 */
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { traduzir } from "@/lib/i18n/dicionario";
import { cepValido, consultarCep, soDigitosCep } from "@/lib/empresas/cep";
import { contextoDaRota } from "@/lib/empresas/rota";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ cep: string }> };

export async function GET(_req: NextRequest, { params }: Params): Promise<Response> {
  const { cep } = await params;
  const r = await contextoDaRota("viewer");
  if (!r.ok) return r.response;
  const { ctx } = r;
  const tr = (texto: string) => traduzir(texto, ctx.idioma ?? "pt-BR");

  if (!cepValido(cep)) {
    return fail("validation_failed", tr("CEP inválido."), 422, { requestId: ctx.requestId });
  }

  const consulta = await consultarCep(soDigitosCep(cep));
  if (!consulta.ok) {
    const naoAchou = consulta.motivo === "nao_encontrado";
    return fail(
      naoAchou ? "not_found" : "upstream_unavailable",
      naoAchou ? tr("CEP não encontrado.") : tr("Não foi possível consultar o CEP agora. Preencha o endereço à mão."),
      naoAchou ? 404 : 502,
      { requestId: ctx.requestId },
    );
  }

  return ok(consulta.dados, { requestId: ctx.requestId });
}
