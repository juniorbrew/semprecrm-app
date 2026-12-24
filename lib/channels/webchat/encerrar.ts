/**
 * O visitante encerra a própria conversa pelo botão da janela do chat no site.
 *
 * Fecha por `fn_service_status`, a mesma transição do botão "Encerrar" da equipe: revisão, carimbo
 * do atendimento e demanda são regras do banco. A pesquisa de satisfação não sai por aqui: a janela
 * para de receber respostas quando o visitante encerra, e a pergunta ficaria sem quem a lesse.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { conversaDoVisitante, type ConversaDoVisitanteParams } from "./eventos";

const STATUS_FINAIS = ["closed", "resolved", "archived"];

/** O id da conversa que ESTE pedido fechou; `null` se não havia conversa ou ela já estava encerrada. */
export async function encerrarConversaDoVisitante(
  admin: SupabaseClient,
  p: ConversaDoVisitanteParams,
): Promise<string | null> {
  const conversaId = await conversaDoVisitante(admin, p);
  if (conversaId === null) return null;

  const { data, error } = await admin
    .from("conversations")
    .select("status")
    .eq("organization_id", p.organizationId)
    .eq("id", conversaId)
    .maybeSingle();
  if (error) throw new Error("webchat_conversa_lookup_failed");
  if (!data || STATUS_FINAIS.includes((data as { status: string }).status)) return null;

  // Sem revisão esperada: o gesto do visitante vale mesmo que a equipe ou a IA mexa na conversa agora.
  const { error: erroAoFechar } = await admin.rpc("fn_service_status", {
    p_org: p.organizationId,
    p_conversation: conversaId,
    p_status: "closed",
  });
  if (erroAoFechar) throw new Error(`webchat_conversa_close_failed: ${erroAoFechar.code ?? ""}`.trim());
  return conversaId;
}
