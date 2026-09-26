/**
 * GET /api/v1/companies/cnpj/:cnpj — consulta o CNPJ na BrasilAPI para
 * preencher o cadastro, e diz se a organização JÁ tem essa empresa.
 *
 * SempreCRM (migration 9001). Só leitura: nada é gravado aqui.
 */
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { traduzir } from "@/lib/i18n/dicionario";
import { consultarCnpj } from "@/lib/empresas/brasil-api";
import { cnpjValido, soDigitosCnpj } from "@/lib/empresas/cnpj";
import { contextoDaRota } from "@/lib/empresas/rota";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ cnpj: string }> };

export async function GET(_req: NextRequest, { params }: Params): Promise<Response> {
  const { cnpj } = await params;
  const r = await contextoDaRota("agent");
  if (!r.ok) return r.response;
  const { ctx, supabase } = r;
  const tr = (texto: string) => traduzir(texto, ctx.idioma ?? "pt-BR");

  const digitos = soDigitosCnpj(cnpj);
  if (!cnpjValido(digitos)) {
    return fail("validation_failed", tr("CNPJ inválido."), 422, { requestId: ctx.requestId });
  }

  const { data: existente } = await supabase
    .from("companies")
    .select("id")
    .eq("organization_id", ctx.organization_id)
    .eq("cnpj", digitos)
    .maybeSingle();
  const existingId = (existente as { id: string } | null)?.id ?? null;

  const consulta = await consultarCnpj(digitos);
  if (!consulta.ok) {
    const naoAchou = consulta.motivo === "nao_encontrado";
    return fail(
      naoAchou ? "not_found" : "upstream_unavailable",
      naoAchou
        ? tr("CNPJ não encontrado na Receita Federal.")
        : tr("Não foi possível consultar o CNPJ agora. Preencha os dados à mão ou tente de novo."),
      naoAchou ? 404 : 502,
      { requestId: ctx.requestId, details: existingId ? { company_id: existingId } : undefined },
    );
  }

  return ok({ ...consulta.dados, existing_company_id: existingId }, { requestId: ctx.requestId });
}
