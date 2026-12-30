import { type NextRequest } from "next/server";
import { z } from "zod";

import { requireRole } from "@/lib/auth/require-role";
import {
  empresasDoContatoHandler,
  vincularContatoAEmpresaHandler,
} from "@/lib/crm-b2b/empresa-do-contato";
import {
  ctxFromAuthz,
  handleRouteError,
  ok,
  requestIdOf,
  seModuloB2bDesligado,
} from "@/lib/crm-b2b/route-helpers";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const bodySchema = z.object({ company_id: z.string().uuid().nullable() });

/** GET /api/v1/contacts/:id/empresa — as empresas do contato e os colegas dele (SempreCRM). */
export async function GET(req: NextRequest, { params }: Ctx): Promise<Response> {
  const requestId = requestIdOf(req);
  const authz = await requireRole("viewer", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const desligado = await seModuloB2bDesligado(requestId, authz.org.orgId);
  if (desligado) return desligado;
  const { id } = await params;

  try {
    const supabase = await createClient();
    return ok(await empresasDoContatoHandler(supabase, ctxFromAuthz(authz, requestId), id), {
      requestId,
    });
  } catch (e) {
    return handleRouteError(e, requestId);
  }
}

/** PATCH /api/v1/contacts/:id/empresa — liga, troca ou desliga a empresa do contato. Só sessão. */
export async function PATCH(req: NextRequest, { params }: Ctx): Promise<Response> {
  const requestId = requestIdOf(req);
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const authz = await requireRole("agent", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const desligado = await seModuloB2bDesligado(requestId, authz.org.orgId);
  if (desligado) return desligado;
  const { id } = await params;

  try {
    const body = bodySchema.parse(await req.json());
    const supabase = await createClient();
    const data = await vincularContatoAEmpresaHandler(
      supabase,
      ctxFromAuthz(authz, requestId),
      authz.user.id,
      id,
      body.company_id,
    );
    return ok(data, { requestId });
  } catch (e) {
    return handleRouteError(e, requestId);
  }
}
