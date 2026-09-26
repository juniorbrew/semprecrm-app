import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/companies/:id/contacts — liga um contato à empresa
 * (`{ contact_id, is_primary? }`; a primeira empresa do contato já é a principal).
 *
 * SempreCRM (migration 9001).
 */
import { type NextRequest } from "next/server";

import { ok } from "@/lib/api/wrappers";
import { validateRequest } from "@/lib/schemas";
import { companyContactLinkSchema } from "@/lib/empresas/schemas";
import { linkContactHandler } from "@/lib/empresas/handlers";
import { contextoDaRota, idsInvalidos, respostaDeErro } from "@/lib/empresas/rota";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const { id } = await params;
  const r = await contextoDaRota("agent");
  if (!r.ok) return r.response;
  const invalido = idsInvalidos(r.ctx, id);
  if (invalido) return invalido;
  try {
    const input = await validateRequest(companyContactLinkSchema, req);
    return ok(await linkContactHandler(r.supabase, r.ctx, id, input), {
      status: 201,
      requestId: r.ctx.requestId,
    });
  } catch (err) {
    return respostaDeErro(err, r.ctx.requestId);
  }
}
