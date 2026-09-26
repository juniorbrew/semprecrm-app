import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET    /api/v1/companies/:id — empresa + contatos (com a principal) + negócios
 * PATCH  /api/v1/companies/:id — edita
 * DELETE /api/v1/companies/:id — apaga (os negócios ficam, sem empresa)
 *
 * SempreCRM (migration 9001).
 */
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { validateRequest } from "@/lib/schemas";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { companyPatchSchema } from "@/lib/empresas/schemas";
import { deleteCompanyHandler, getCompanyHandler, updateCompanyHandler } from "@/lib/empresas/handlers";
import { contextoDaRota, respostaDeErro } from "@/lib/empresas/rota";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Params = { params: Promise<{ id: string }> };

function naoEncontrada(requestId: string, idioma: Idioma | undefined): Response {
  return fail("not_found", traduzir("Empresa não encontrada.", idioma ?? "pt-BR"), 404, { requestId });
}

export async function GET(_req: NextRequest, { params }: Params): Promise<Response> {
  const { id } = await params;
  const r = await contextoDaRota("viewer");
  if (!r.ok) return r.response;
  if (!UUID.test(id)) return naoEncontrada(r.ctx.requestId, r.ctx.idioma);
  try {
    return ok(await getCompanyHandler(r.supabase, r.ctx, id), { requestId: r.ctx.requestId });
  } catch (err) {
    return respostaDeErro(err, r.ctx.requestId);
  }
}

export async function PATCH(req: NextRequest, { params }: Params): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const { id } = await params;
  const r = await contextoDaRota("agent");
  if (!r.ok) return r.response;
  if (!UUID.test(id)) return naoEncontrada(r.ctx.requestId, r.ctx.idioma);
  try {
    const input = await validateRequest(companyPatchSchema, req);
    return ok(await updateCompanyHandler(r.supabase, r.ctx, id, input), { requestId: r.ctx.requestId });
  } catch (err) {
    return respostaDeErro(err, r.ctx.requestId);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const { id } = await params;
  const r = await contextoDaRota("agent");
  if (!r.ok) return r.response;
  if (!UUID.test(id)) return naoEncontrada(r.ctx.requestId, r.ctx.idioma);
  try {
    return ok(await deleteCompanyHandler(r.supabase, r.ctx, id), { requestId: r.ctx.requestId });
  } catch (err) {
    return respostaDeErro(err, r.ctx.requestId);
  }
}
