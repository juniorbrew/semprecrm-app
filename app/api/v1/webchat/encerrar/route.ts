/**
 * POST /api/v1/webchat/encerrar — o visitante encerra a conversa dele no chat no site (spec 36).
 *
 * Pública, com o token de visitante no cabeçalho `Authorization: Bearer` (nunca na URL). A conexão,
 * a organização e a conversa saem do TOKEN e do banco; o pedido não traz corpo nem parâmetro.
 * Repetir o pedido não muda nada: conversa já encerrada (ou inexistente) também responde 200.
 */
import { fail, ok } from "@/lib/api/wrappers";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { audit } from "@/lib/audit";
import { conexaoPeloId, tokenDoBearer } from "@/lib/channels/webchat/conexao-pela-chave";
import { encerrarConversaDoVisitante } from "@/lib/channels/webchat/encerrar";
import { descreverErro } from "@/lib/channels/webchat/entrada-publica";
import { lerTokenDeVisitante } from "@/lib/channels/webchat/token";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

/** Por visitante: 6 pedidos por minuto. */
const LIMITE_POR_VISITANTE = 6;
const JANELA_SEGUNDOS = 60;

export async function POST(req: Request) {
  try {
    const token = tokenDoBearer(req.headers);
    if (!token) return fail("unauthenticated", "Missing token.", 401);

    const visitante = lerTokenDeVisitante(token, new Date());
    if (!visitante.ok) {
      // Sem segredo no servidor nenhum token pode ser conferido: defeito de configuração, e não
      // credencial errada. Por isso 500 e registro, e não 401.
      if (visitante.motivo === "segredo_ausente") {
        logger.error("webchat: INTERNAL_SECRET ausente; token de visitante não pode ser conferido", {
          rota: "encerrar",
          motivo: visitante.motivo,
        });
        return fail("internal_error", "Internal error.", 500);
      }
      return fail("unauthenticated", "Invalid token.", 401);
    }

    const teto = await checkRateLimit(
      `webchat:encerrar:visitante:${visitante.visitanteId}`,
      LIMITE_POR_VISITANTE,
      JANELA_SEGUNDOS,
    );
    if (!teto.allowed) {
      return fail("rate_limited", "Too many requests.", 429, {
        headers: { "Retry-After": String(JANELA_SEGUNDOS) },
      });
    }

    const admin = createAdminClient();
    const conexao = await conexaoPeloId(admin, visitante.channelSessionId);
    // Conexão arquivada, organização suspensa ou módulo desligado: o mesmo 404 da chave.
    if (!conexao) return fail("not_found", "Not found.", 404);

    const conversaId = await encerrarConversaDoVisitante(admin, {
      organizationId: conexao.organizationId,
      channelSessionId: conexao.id,
      visitanteId: visitante.visitanteId,
    });
    if (conversaId !== null) {
      void audit({
        action: "conversation.closed_by_visitor",
        organizationId: conexao.organizationId,
        resourceType: "conversation",
        resourceId: conversaId,
        metadata: { channel_session_id: conexao.id },
      });
    }
    return ok({ encerrada: true });
  } catch (erro) {
    logger.error("webchat: erro na rota pública de encerrar", { rota: "encerrar", ...descreverErro(erro) });
    return fail("internal_error", "Internal error.", 500);
  }
}
