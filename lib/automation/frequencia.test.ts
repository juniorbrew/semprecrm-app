/**
 * Frequência das automações (SempreCRM, 9002): o escopo que cada frequência
 * reserva, o erro que devolve o evento à fila quando a reserva não responde, a
 * devolução da vez, e o "primeiro contato". O banco de verdade (a atomicidade
 * da reserva) está em tests/invariants/automacao-frequencia.test.ts.
 */
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { EventRow } from "@/lib/event-log/dispatcher";
import { frequenciaPadraoDoGatilho } from "./frequencia-regras";
import {
  deveDevolverAVez,
  primeiroContato,
  ReservaIndisponivel,
  reservarVezDaRegra,
  reservarVezDasRegras,
} from "./frequencia";

vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));

const ORG = "org-1";

function evento(payload: Record<string, unknown> = {}, entityKind = "message"): EventRow {
  return {
    id: "ev-1",
    organization_id: ORG,
    event_type: "message.received",
    entity_kind: entityKind,
    entity_id: "msg-2",
    payload,
    metadata: {},
  } as unknown as EventRow;
}

interface Opcoes {
  /** Resposta da reserva por regra (padrão: true). */
  reservou?: boolean;
  /** Regras cuja reserva dá erro de banco. */
  erroNaReservaDe?: string[];
  mensagem?: Record<string, unknown> | null;
  conversa?: { id: string; service_revision: number } | null;
  mensagensAnteriores?: number;
}

/** Admin de mentira: registra os `rpc` e responde mensagens/conversas. */
function fakeAdmin(opts: Opcoes) {
  const rpc = vi.fn(async (nome: string, args: Record<string, unknown>) => {
    if (nome === "fn_automacao_reservar") {
      if (opts.erroNaReservaDe?.includes(args.p_rule as string)) return { data: null, error: { message: "fora" } };
      return { data: opts.reservou ?? true, error: null };
    }
    return { data: null, error: null };
  });
  const or = vi.fn();
  const from = vi.fn((tabela: string) => {
    const q: Record<string, unknown> = {};
    const cadeia = () => q;
    for (const m of ["select", "eq", "neq", "order", "limit"]) q[m] = vi.fn(cadeia);
    q.or = vi.fn((filtro: string) => {
      or(filtro);
      return q;
    });
    q.maybeSingle = vi.fn(async () => ({
      data: tabela === "conversations" ? (opts.conversa ?? null) : (opts.mensagem ?? null),
      error: null,
    }));
    q.then = (res: (v: unknown) => unknown) =>
      Promise.resolve({
        data: Array.from({ length: opts.mensagensAnteriores ?? 0 }, (_, i) => ({ id: `m${i}` })),
        error: null,
      }).then(res);
    return q;
  });
  return { admin: { rpc, from } as unknown as SupabaseClient, rpc, or };
}

const CONTEXTO = { contact: { id: "c-1" } };

describe("reservarVezDaRegra", () => {
  it("toda vez: nem pergunta ao banco", async () => {
    const { admin, rpc } = fakeAdmin({});
    const r = await reservarVezDaRegra(admin, evento(), { id: "r1", run_frequency: "every_time" }, CONTEXTO);
    expect(r).toEqual({ permitido: true });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("sem contato: roda como sempre", async () => {
    const { admin, rpc } = fakeAdmin({});
    const r = await reservarVezDaRegra(admin, evento(), { id: "r1", run_frequency: "once_per_contact" }, {});
    expect(r.permitido).toBe(true);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("uma vez por contato: escopo 'contato'; já rodou → não permite", async () => {
    const { admin, rpc } = fakeAdmin({ reservou: false });
    const r = await reservarVezDaRegra(admin, evento(), { id: "r1", run_frequency: "once_per_contact" }, CONTEXTO);
    expect(r.permitido).toBe(false);
    expect(rpc).toHaveBeenCalledWith(
      "fn_automacao_reservar",
      expect.objectContaining({ p_scope: "contato", p_contact: "c-1", p_event: "ev-1" }),
    );
  });

  it("uma vez por atendimento, em mensagem: usa a conversa e a revisão DA MENSAGEM", async () => {
    const { admin, rpc } = fakeAdmin({
      mensagem: { conversation_id: "conv-9", service_revision: 2 },
      conversa: { id: "conv-9", service_revision: 5 },
    });
    await reservarVezDaRegra(admin, evento(), { id: "r1", run_frequency: "once_per_attendance" }, CONTEXTO);
    expect(rpc).toHaveBeenCalledWith("fn_automacao_reservar", expect.objectContaining({ p_scope: "atendimento:conv-9:2" }));
  });

  it("uma vez por atendimento fora de mensagem: a conversa mais recente do contato", async () => {
    const { admin, rpc } = fakeAdmin({ conversa: { id: "conv-3", service_revision: 4 } });
    await reservarVezDaRegra(admin, evento({}, "crm_lead"), { id: "r1", run_frequency: "once_per_attendance" }, CONTEXTO);
    expect(rpc).toHaveBeenCalledWith("fn_automacao_reservar", expect.objectContaining({ p_scope: "atendimento:conv-3:4" }));
  });

  it("uma vez por atendimento sem conversa: vira uma vez por contato", async () => {
    const { admin, rpc } = fakeAdmin({ conversa: null });
    await reservarVezDaRegra(admin, evento({}, "crm_lead"), { id: "r1", run_frequency: "once_per_attendance" }, CONTEXTO);
    expect(rpc).toHaveBeenCalledWith("fn_automacao_reservar", expect.objectContaining({ p_scope: "contato" }));
  });

  it("intervalo: manda as horas", async () => {
    const { admin, rpc } = fakeAdmin({});
    await reservarVezDaRegra(admin, evento(), { id: "r1", run_frequency: "cooldown", cooldown_hours: "12" }, CONTEXTO);
    expect(rpc).toHaveBeenCalledWith(
      "fn_automacao_reservar",
      expect.objectContaining({ p_scope: "intervalo", p_cooldown_hours: 12 }),
    );
  });

  it("reserva que não responde: lança (o evento volta para a fila, não se perde)", async () => {
    const { admin } = fakeAdmin({ erroNaReservaDe: ["r1"] });
    await expect(
      reservarVezDaRegra(admin, evento(), { id: "r1", run_frequency: "once_per_contact" }, CONTEXTO),
    ).rejects.toBeInstanceOf(ReservaIndisponivel);
  });

  it("liberar chama fn_automacao_liberar com o mesmo escopo", async () => {
    const { admin, rpc } = fakeAdmin({});
    const r = await reservarVezDaRegra(admin, evento(), { id: "r1", run_frequency: "once_per_contact" }, CONTEXTO);
    await r.liberar?.();
    expect(rpc).toHaveBeenLastCalledWith("fn_automacao_liberar", { p_rule: "r1", p_contact: "c-1", p_scope: "contato" });
  });
});

describe("reservarVezDasRegras", () => {
  it("se uma reserva falha, as já feitas são devolvidas e nenhuma regra age", async () => {
    const { admin, rpc } = fakeAdmin({ erroNaReservaDe: ["r2"] });
    await expect(
      reservarVezDasRegras(
        admin,
        evento(),
        [
          { id: "r1", run_frequency: "once_per_contact" },
          { id: "r2", run_frequency: "once_per_contact" },
        ],
        CONTEXTO,
      ),
    ).rejects.toBeInstanceOf(ReservaIndisponivel);
    expect(rpc).toHaveBeenCalledWith("fn_automacao_liberar", { p_rule: "r1", p_contact: "c-1", p_scope: "contato" });
  });
});

describe("deveDevolverAVez", () => {
  it("só quando TODAS as ações falharam; pulada por motivo fixo segura a vez", () => {
    expect(deveDevolverAVez([{ type: "a", status: "failed" }, { type: "b", status: "failed" }] as never)).toBe(true);
    expect(deveDevolverAVez([{ type: "a", status: "skipped" }] as never)).toBe(false);
    expect(deveDevolverAVez([{ type: "a", status: "skipped" }, { type: "b", status: "failed" }] as never)).toBe(false);
    expect(deveDevolverAVez([{ type: "a", status: "success" }, { type: "b", status: "failed" }] as never)).toBe(false);
    expect(deveDevolverAVez([{ type: "a", status: "postponed" }] as never)).toBe(false);
    expect(deveDevolverAVez([])).toBe(false);
  });
});

describe("primeiroContato", () => {
  const payload = { contact_id: "c-1", message_id: "msg-2", direction: "inbound" };

  it("nenhuma mensagem ANTERIOR do contato → sim", async () => {
    const { admin } = fakeAdmin({ mensagem: { created_at: "2026-09-27T10:00:00Z" }, mensagensAnteriores: 0 });
    expect(await primeiroContato(admin, evento(payload))).toBe("sim");
  });

  it("compara só com as anteriores (rajada: a segunda já gravada não conta)", async () => {
    const { admin, or } = fakeAdmin({ mensagem: { created_at: "2026-09-27T10:00:00Z" } });
    await primeiroContato(admin, evento(payload));
    expect(or).toHaveBeenCalledWith(
      "created_at.lt.2026-09-27T10:00:00Z,and(created_at.eq.2026-09-27T10:00:00Z,id.lt.msg-2)",
    );
  });

  it("já tinha escrito antes → nao", async () => {
    const { admin } = fakeAdmin({ mensagem: { created_at: "2026-09-27T10:00:00Z" }, mensagensAnteriores: 1 });
    expect(await primeiroContato(admin, evento(payload))).toBe("nao");
  });

  it("mensagem que saiu (outbound) não é contato do cliente", async () => {
    const { admin } = fakeAdmin({});
    expect(await primeiroContato(admin, evento({ ...payload, direction: "outbound" }))).toBeNull();
  });

  it("mensagem não encontrada → sem a condição (null), não quebra", async () => {
    const { admin } = fakeAdmin({ mensagem: null });
    expect(await primeiroContato(admin, evento(payload))).toBeNull();
  });
});

describe("frequência padrão por gatilho", () => {
  it("mensagem recebida → uma vez por atendimento; o resto → toda vez", () => {
    expect(frequenciaPadraoDoGatilho("message.received")).toBe("once_per_attendance");
    expect(frequenciaPadraoDoGatilho("lead.created")).toBe("every_time");
  });
});
