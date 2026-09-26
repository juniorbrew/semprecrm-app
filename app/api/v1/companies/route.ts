import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET  /api/v1/companies — lista de empresas-clientes (busca por nome, fantasia ou CNPJ)
 * POST /api/v1/companies — cria empresa-cliente
 *
 * SempreCRM (migration 9001). Lógica em lib/empresas/handlers.ts.
 */
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { validateRequest } from "@/lib/schemas";
import { traduzir } from "@/lib/i18n/dicionario";
import { companyCreateSchema, companyListQuerySchema } from "@/lib/empresas/schemas";
import { createCompanyHandler, listCompaniesHandler } from "@/lib/empresas/handlers";
import { contextoDaRota, respostaDeErro } from "@/lib/empresas/rota";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const r = await contextoDaRota("viewer");
  if (!r.ok) return r.response;
  const { ctx, supabase } = r;

  const url = new URL(req.url);
  const parsed = companyListQuerySchema.safeParse({
    search: url.searchParams.get("search") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
    offset: url.searchParams.get("offset") ?? undefined,
  });
  if (!parsed.success) {
    return fail("validation_failed", traduzir("Query inválida.", ctx.idioma ?? "pt-BR"), 422, {
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
      requestId: ctx.requestId,
    });
  }

  try {
    const { companies, total } = await listCompaniesHandler(supabase, ctx, parsed.data);
    return ok(companies, { requestId: ctx.requestId, meta: { total } });
  } catch (err) {
    return respostaDeErro(err, ctx.requestId);
  }
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const r = await contextoDaRota("agent");
  if (!r.ok) return r.response;
  const { ctx, supabase } = r;

  try {
    const input = await validateRequest(companyCreateSchema, req);
    const company = await createCompanyHandler(supabase, ctx, input);
    return ok(company, { status: 201, requestId: ctx.requestId });
  } catch (err) {
    return respostaDeErro(err, ctx.requestId);
  }
}
