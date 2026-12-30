import { type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { historicoDaEmpresaHandler } from "@/lib/crm-b2b/empresa-do-contato";
import {
  ctxFromAuthz,
  handleRouteError,
  ok,
  requestIdOf,
  seModuloB2bDesligado,
} from "@/lib/crm-b2b/route-helpers";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/v1/companies/:id/historico — conversas e negócios dos contatos da empresa (SempreCRM). */
export async function GET(req: NextRequest, { params }: Ctx): Promise<Response> {
  const requestId = requestIdOf(req);
  const authz = await requireRole("viewer", { requestId, resource: "companies" });
  if (!authz.ok) return authz.response;
  const desligado = await seModuloB2bDesligado(requestId, authz.org.orgId);
  if (desligado) return desligado;
  const { id } = await params;

  try {
    const supabase = await createClient();
    return ok(await historicoDaEmpresaHandler(supabase, ctxFromAuthz(authz, requestId), id), {
      requestId,
    });
  } catch (e) {
    return handleRouteError(e, requestId);
  }
}
