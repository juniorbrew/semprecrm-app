/**
 * Frequência das automações (SempreCRM, migration 9002).
 *
 * `message.received` dispara a cada mensagem. Sem frequência, a regra de
 * boas-vindas respondia TODA mensagem do cliente com a mesma saudação. Aqui a
 * regra reserva a vez por contato antes de agir:
 *
 *  - `every_time`         → não reserva nada (o comportamento de sempre);
 *  - `once_per_contact`   → escopo `contato`;
 *  - `once_per_attendance`→ escopo `atendimento:<conversa>:<service_revision>`
 *                           (a revisão sobe quando a conversa reabre, então cada
 *                           atendimento novo tem a sua vez);
 *  - `cooldown`           → escopo `intervalo`, que libera de novo depois de
 *                           `cooldown_hours`.
 *
 * A reserva é atômica no banco (`fn_automacao_reservar`). Quando a regra casou
 * mas não fez nada (toda ação pulada ou falha), a vez é devolvida
 * (`fn_automacao_liberar`): uma falha de envio não pode gastar a única vez.
 *
 * Sem contato não há a quem limitar, e a regra roda como sempre.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { EventRow } from "@/lib/event-log/dispatcher";
import type { ActionResultDetail } from "@/lib/automation/types";
import { logger } from "@/lib/logger";
import { FREQUENCIAS, type Frequencia } from "@/lib/automation/frequencia-regras";

export { FREQUENCIAS, frequenciaPadraoDoGatilho, type Frequencia } from "@/lib/automation/frequencia-regras";

export interface RegraComFrequencia {
  id: string;
  run_frequency?: string | null;
  cooldown_hours?: number | string | null;
}

export interface Reserva {
  /** A regra pode agir agora. */
  permitido: boolean;
  /** Devolve a vez (a regra casou mas não fez nada). Ausente quando nada foi reservado. */
  liberar?: () => Promise<void>;
}

const LIVRE: Reserva = { permitido: true };

async function escopoDoAtendimento(
  admin: SupabaseClient,
  row: EventRow,
  contatoId: string,
): Promise<string> {
  const conversaDoEvento = typeof row.payload?.conversation_id === "string" ? row.payload.conversation_id : null;
  let query = admin
    .from("conversations")
    .select("id, service_revision")
    .eq("organization_id", row.organization_id)
    .limit(1);
  query = conversaDoEvento
    ? query.eq("id", conversaDoEvento)
    : query.eq("contact_id", contatoId).order("created_at", { ascending: false });
  const { data } = await query.maybeSingle();
  const conversa = data as { id: string; service_revision: number | string | null } | null;
  // Gatilho sem conversa (lead, tag, agenda): "uma vez por atendimento" vira
  // "uma vez por contato" — é o mais perto do que a pessoa pediu.
  if (!conversa) return "contato";
  return `atendimento:${conversa.id}:${conversa.service_revision ?? 1}`;
}

/** Reserva a vez da regra para o contato do evento, conforme a frequência dela. */
export async function reservarVezDaRegra(
  admin: SupabaseClient,
  row: EventRow,
  regra: RegraComFrequencia,
  context: Record<string, unknown>,
): Promise<Reserva> {
  const frequencia = (regra.run_frequency ?? "every_time") as Frequencia;
  if (frequencia === "every_time" || !FREQUENCIAS.includes(frequencia)) return LIVRE;
  const contato = context.contact as { id?: string } | undefined;
  if (!contato?.id) return LIVRE;
  const contatoId = contato.id;

  const escopo =
    frequencia === "once_per_contact"
      ? "contato"
      : frequencia === "cooldown"
        ? "intervalo"
        : await escopoDoAtendimento(admin, row, contatoId);
  const horas = frequencia === "cooldown" ? Number(regra.cooldown_hours) : null;

  const { data, error } = await admin.rpc("fn_automacao_reservar", {
    p_org: row.organization_id,
    p_rule: regra.id,
    p_contact: contatoId,
    p_scope: escopo,
    p_cooldown_hours: horas && Number.isFinite(horas) ? horas : null,
  });
  if (error) {
    // Falha FECHADA: sem saber se já rodou, não arrisca repetir a mensagem.
    logger.error("[automation.frequencia] reserva falhou — regra não roda", {
      rule_id: regra.id,
      organization_id: row.organization_id,
      error: error.message,
    });
    return { permitido: false };
  }
  if (data !== true) return { permitido: false };

  return {
    permitido: true,
    liberar: async () => {
      const { error: errLiberar } = await admin.rpc("fn_automacao_liberar", {
        p_rule: regra.id,
        p_contact: contatoId,
        p_scope: escopo,
      });
      if (errLiberar) {
        logger.error("[automation.frequencia] não foi possível devolver a vez", {
          rule_id: regra.id,
          error: errLiberar.message,
        });
      }
    },
  };
}

/** A regra casou mas nada saiu: toda ação foi pulada ou falhou. */
export function nadaFoiFeito(resultados: ActionResultDetail[]): boolean {
  return resultados.length > 0 && resultados.every((r) => r.status === "failed" || r.status === "skipped");
}

/**
 * "É o primeiro contato": a mensagem recebida é a primeira que ESTE contato
 * manda, em qualquer conversa. Vai para o contexto como `event.primeiro_contato`
 * = "sim" | "nao", o formato de texto que as condições comparam.
 */
export async function primeiroContato(
  admin: SupabaseClient,
  row: EventRow,
): Promise<"sim" | "nao" | null> {
  const contatoId = typeof row.payload?.contact_id === "string" ? row.payload.contact_id : null;
  const mensagemId = typeof row.payload?.message_id === "string" ? row.payload.message_id : row.entity_id;
  if (!contatoId || !mensagemId || row.payload?.direction !== "inbound") return null;
  try {
    const { data, error } = await admin
      .from("messages")
      .select("id")
      .eq("organization_id", row.organization_id)
      .eq("contact_id", contatoId)
      .eq("direction", "inbound")
      .neq("id", mensagemId)
      .limit(1);
    if (error) return null;
    return (data ?? []).length === 0 ? "sim" : "nao";
  } catch {
    // Sem a resposta, a condição simplesmente não existe no contexto (campo
    // ausente = condição falsa): a regra não quebra por causa dela.
    return null;
  }
}
