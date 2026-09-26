/**
 * Cola comum das rotas de empresas-clientes: autenticação por papel e a
 * tradução de `ApiError` para a resposta `fail(...)`. O `requireSupportWrite`
 * fica em CADA handler de escrita, na própria rota (cerca
 * `suporte-cobertura-de-efeitos` lê o arquivo da rota).
 */
import { randomUUID } from "node:crypto";

import { ApiError } from "@/lib/api/types";
import { fail } from "@/lib/api/wrappers";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";

type Papel = "viewer" | "agent";

export async function contextoDaRota(
  papel: Papel,
): Promise<
  | { ok: true; ctx: HandlerCtx; supabase: Awaited<ReturnType<typeof createClient>> }
  | { ok: false; response: Response }
> {
  const requestId = randomUUID();
  const authz = await requireRole(papel, { requestId, resource: "companies" });
  if (!authz.ok) return { ok: false, response: authz.response };
  return {
    ok: true,
    supabase: await createClient(),
    ctx: {
      organization_id: authz.org.orgId,
      actor: { type: "user", id: authz.user.id },
      requestId,
      idioma: authz.user.idioma,
    },
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Id de caminho malformado vira 400 aqui, antes de chegar ao Postgres (22P02 → 500). */
export function idsInvalidos(ctx: HandlerCtx, ...ids: string[]): Response | null {
  if (ids.every((id) => UUID.test(id))) return null;
  return fail("invalid_request", traduzir("Identificador inválido.", ctx.idioma ?? "pt-BR"), 400, {
    requestId: ctx.requestId,
  });
}

export function respostaDeErro(err: unknown, requestId: string): Response {
  if (err instanceof ApiError) {
    return fail(err.code, err.message, err.status, {
      details: err.details as Record<string, unknown> | undefined,
      requestId,
    });
  }
  throw err;
}
