/**
 * Frequência das automações — as regras puras, sem banco (SempreCRM, 9002).
 * Separado de `frequencia.ts` porque a TELA (schema do editor) também usa, e
 * `frequencia.ts` é código de servidor.
 */
export const FREQUENCIAS = ["every_time", "once_per_contact", "once_per_attendance", "cooldown"] as const;
export type Frequencia = (typeof FREQUENCIAS)[number];

export const COOLDOWN_MIN_HORAS = 0.05;
export const COOLDOWN_MAX_HORAS = 720;

/**
 * O padrão que a TELA sugere ao escolher o gatilho numa regra nova. O banco
 * guarda `every_time` para regra sem escolha (as que já existiam não mudam).
 * Mensagem recebida é o gatilho que repete sem parar: uma vez por atendimento.
 */
export function frequenciaPadraoDoGatilho(gatilho: string): Frequencia {
  return gatilho === "message.received" ? "once_per_attendance" : "every_time";
}
