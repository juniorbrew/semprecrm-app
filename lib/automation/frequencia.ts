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
 *                           atendimento novo tem a sua vez). Em mensagem, a
 *                           revisão é a da PRÓPRIA mensagem: um evento processado
 *                           com atraso conta no atendimento a que pertence;
 *  - `cooldown`           → escopo `intervalo`, que libera de novo depois de
 *                           `cooldown_hours`.
 *
 * A reserva é atômica no banco (`fn_automacao_reservar`). Quando TODAS as ações
 * falharam, a vez é devolvida (`fn_automacao_liberar`): uma falha de envio não
 * pode gastar a única vez. Ação PULADA por motivo que não muda sozinho (sem
 * consentimento, contato bloqueado, sem telefone) não devolve: senão cada
 * mensagem seguinte refaria a regra e encheria a Atividade de falhas.
 *
 * Reserva que não responde (banco fora) LANÇA `ReservaIndisponivel`: o motor
 * devolve erro para o evento inteiro e o dispatcher tenta de novo — a regra não
 * se perde calada.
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
  /** Devolve a vez (todas as ações falharam). Ausente quando nada foi reservado. */
  liberar?: () => Promise<void>;
  /** A regra agiu: a nova tentativa do mesmo evento não pode reusar a reserva. */
  confirmar?: () => Promise<void>;
}

/** A reserva não pôde ser feita (banco fora): o evento deve ser tentado de novo. */
export class ReservaIndisponivel extends Error {}

const LIVRE: Reserva = { permitido: true };

async function escopoDoAtendimento(
  admin: SupabaseClient,
  row: EventRow,
  contatoId: string,
): Promise<string> {
  // Mensagem: o atendimento é o da PRÓPRIA mensagem (conversa + revisão
  // gravadas nela na mesma transação do insert).
  if (row.entity_kind === "message" && row.entity_id) {
    const { data, error } = await admin
      .from("messages")
      .select("conversation_id, service_revision")
      .eq("id", row.entity_id)
      .eq("organization_id", row.organization_id)
      .maybeSingle();
    if (error) throw new ReservaIndisponivel(error.message);
    const msg = data as { conversation_id: string | null; service_revision: number | string | null } | null;
    if (msg?.conversation_id && msg.service_revision != null) {
      return `atendimento:${msg.conversation_id}:${msg.service_revision}`;
    }
  }

  const conversaDoEvento = typeof row.payload?.conversation_id === "string" ? row.payload.conversation_id : null;
  let query = admin
    .from("conversations")
    .select("id, service_revision")
    .eq("organization_id", row.organization_id)
    .limit(1);
  query = conversaDoEvento
    ? query.eq("id", conversaDoEvento)
    : query.eq("contact_id", contatoId).order("created_at", { ascending: false });
  const { data, error } = await query.maybeSingle();
  if (error) throw new ReservaIndisponivel(error.message);
  const conversa = data as { id: string; service_revision: number | string | null } | null;
  // Gatilho sem conversa (lead, tag, agenda): "uma vez por atendimento" vira
  // "uma vez por contato" — é o mais perto do que a pessoa pediu.
  if (!conversa) return "contato";
  return `atendimento:${conversa.id}:${conversa.service_revision ?? 1}`;
}

/**
 * Reserva a vez da regra para o contato do evento, conforme a frequência dela.
 * Lança `ReservaIndisponivel` quando o banco não responde.
 */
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
    // A nova tentativa do MESMO evento reconhece a reserva como sua.
    p_event: row.id,
  });
  if (error) {
    logger.error("[automation.frequencia] reserva falhou — o evento volta para a fila", {
      rule_id: regra.id,
      organization_id: row.organization_id,
      error: error.message,
    });
    throw new ReservaIndisponivel(error.message);
  }
  if (data !== true) return { permitido: false };

  const chamar = async (fn: "fn_automacao_liberar" | "fn_automacao_confirmar") => {
    const { error: err } = await admin.rpc(fn, { p_rule: regra.id, p_contact: contatoId, p_scope: escopo });
    if (err) logger.error(`[automation.frequencia] ${fn} falhou`, { rule_id: regra.id, error: err.message });
  };

  return {
    permitido: true,
    confirmar: () => chamar("fn_automacao_confirmar"),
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

/**
 * Reserva a vez de TODAS as regras antes de qualquer uma agir. Se o banco não
 * responder para alguma, devolve as que já reservou e lança: nenhuma age, e o
 * evento inteiro volta para a fila (senão as regras "toda vez" que já tivessem
 * agido repetiriam na nova tentativa).
 */
export async function reservarVezDasRegras(
  admin: SupabaseClient,
  row: EventRow,
  regras: RegraComFrequencia[],
  context: Record<string, unknown>,
): Promise<Map<string, Reserva>> {
  const reservas = new Map<string, Reserva>();
  try {
    for (const regra of regras) reservas.set(regra.id, await reservarVezDaRegra(admin, row, regra, context));
  } catch (err) {
    for (const r of reservas.values()) await r.liberar?.();
    throw err;
  }
  return reservas;
}

/**
 * A vez volta só quando TODAS as ações falharam (tentaram e não conseguiram).
 * Ação pulada por motivo fixo (consentimento, bloqueio, sem telefone) segura a
 * vez: repetir a cada mensagem não mudaria o desfecho.
 */
export function deveDevolverAVez(resultados: ActionResultDetail[]): boolean {
  return resultados.length > 0 && resultados.every((r) => r.status === "failed");
}

/**
 * "É o primeiro contato": a mensagem recebida é a primeira que ESTE contato
 * manda, em qualquer conversa. Conta só as mensagens ANTERIORES a esta (pela
 * hora e, no empate, pelo id): numa rajada "Oi" + "tudo bem?", a primeira segue
 * sendo a primeira mesmo quando a segunda já está gravada. Vai para o contexto
 * como `event.primeiro_contato` = "sim" | "nao".
 */
export async function primeiroContato(
  admin: SupabaseClient,
  row: EventRow,
): Promise<"sim" | "nao" | null> {
  const contatoId = typeof row.payload?.contact_id === "string" ? row.payload.contact_id : null;
  const mensagemId = typeof row.payload?.message_id === "string" ? row.payload.message_id : row.entity_id;
  if (!contatoId || !mensagemId || row.payload?.direction !== "inbound") return null;
  try {
    const { data: msg, error: errMsg } = await admin
      .from("messages")
      .select("created_at")
      .eq("id", mensagemId)
      .eq("organization_id", row.organization_id)
      .maybeSingle();
    const criadaEm = (msg as { created_at?: string } | null)?.created_at;
    if (errMsg || !criadaEm) return null;
    const { data, error } = await admin
      .from("messages")
      .select("id")
      .eq("organization_id", row.organization_id)
      .eq("contact_id", contatoId)
      .eq("direction", "inbound")
      .or(`created_at.lt.${criadaEm},and(created_at.eq.${criadaEm},id.lt.${mensagemId})`)
      .limit(1);
    if (error) return null;
    return (data ?? []).length === 0 ? "sim" : "nao";
  } catch {
    // Sem a resposta, a condição simplesmente não existe no contexto (campo
    // ausente = condição falsa): a regra não quebra por causa dela.
    return null;
  }
}
