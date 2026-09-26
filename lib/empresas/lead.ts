/**
 * A empresa-cliente do negócio tem de ser DESTA organização (SempreCRM,
 * migration 9001). Mesmo desenho de `contatoDaOrgOrThrow` em
 * `app/api/v1/leads/_handler.ts`: 404 igual para "não existe" e "é de outra
 * organização", respondido ANTES do insert/update. O gatilho
 * `trg_empresa_cliente_da_propria_org` segura quem escrever direto no banco.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "@/lib/api/types";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { traduzir } from "@/lib/i18n/dicionario";

export async function empresaDaOrgOrThrow(
  supabase: SupabaseClient,
  ctx: HandlerCtx,
  companyId: string,
): Promise<void> {
  const { data, error } = await supabase
    .from("companies")
    .select("id")
    .eq("id", companyId)
    .eq("organization_id", ctx.organization_id)
    .maybeSingle();
  if (error) throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  if (!data) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      traduzir("Empresa não encontrada.", ctx.idioma ?? "pt-BR"),
    );
  }
}
