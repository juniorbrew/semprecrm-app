import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * PATCH  /api/v1/companies/:id/contacts/:contactId — `{ is_primary: true }` torna esta a empresa principal do contato
 * DELETE /api/v1/companies/:id/contacts/:contactId — desliga o contato da empresa
 *
 * SempreCRM (migration 9001).
 */
import { type NextRequest } from "next/server";

import { ok } from "@/lib/api/wrappers";
import { validateRequest } from "@/lib/schemas";
import { companyContactPatchSchema } from "@/lib/empresas/schemas";
import { setPrimaryCompanyHandler, unlinkContactHandler } from "@/lib/empresas/handlers";
import { contextoDaRota, idsInvalidos, respostaDeErro } from "@/lib/empresas/rota";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; contactId: string }> };

export async function PATCH(req: NextRequest, { params }: Params): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const { id, contactId } = await params;
  const r = await contextoDaRota("agent");
  if (!r.ok) return r.response;
  const invalido = idsInvalidos(r.ctx, id, contactId);
  if (invalido) return invalido;
  try {
    await validateRequest(companyContactPatchSchema, req);
    return ok(await setPrimaryCompanyHandler(r.supabase, r.ctx, id, contactId), {
      requestId: r.ctx.requestId,
    });
  } catch (err) {
    return respostaDeErro(err, r.ctx.requestId);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const { id, contactId } = await params;
  const r = await contextoDaRota("agent");
  if (!r.ok) return r.response;
  const invalido = idsInvalidos(r.ctx, id, contactId);
  if (invalido) return invalido;
  try {
    return ok(await unlinkContactHandler(r.supabase, r.ctx, id, contactId), {
      requestId: r.ctx.requestId,
    });
  } catch (err) {
    return respostaDeErro(err, r.ctx.requestId);
  }
}
