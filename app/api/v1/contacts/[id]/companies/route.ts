/**
 * GET /api/v1/contacts/:id/companies — as empresas-clientes do contato (a principal primeiro).
 *
 * SempreCRM (migration 9001).
 */
import { type NextRequest } from "next/server";

import { ok } from "@/lib/api/wrappers";
import { companiesOfContactHandler } from "@/lib/empresas/handlers";
import { contextoDaRota, idsInvalidos, respostaDeErro } from "@/lib/empresas/rota";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params): Promise<Response> {
  const { id } = await params;
  const r = await contextoDaRota("viewer");
  if (!r.ok) return r.response;
  const invalido = idsInvalidos(r.ctx, id);
  if (invalido) return invalido;
  try {
    return ok(await companiesOfContactHandler(r.supabase, r.ctx, id), { requestId: r.ctx.requestId });
  } catch (err) {
    return respostaDeErro(err, r.ctx.requestId);
  }
}
