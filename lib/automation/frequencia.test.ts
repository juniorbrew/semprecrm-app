/**
 * Frequência das automações (SempreCRM, 9002): o escopo que cada frequência
 * reserva, a falha FECHADA quando a reserva não responde, a devolução da vez, e
 * o "primeiro contato". O banco de verdade (a atomicidade da reserva) está em
 * tests/invariants/automacao-frequencia.test.ts.
 */
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { EventRow } from "@/lib/event-log/dispatcher";
import { frequenciaPadraoDoGatilho } from "./frequencia-regras";
import { nadaFoiFeito, primeiroContato, reservarVezDaRegra } from "./frequencia";

vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));

const ORG = "org-1";

function evento(payload: Record<string, unknown> = {}): EventRow {
  return {
    id: "ev-1",
    organization_id: ORG,
    event_type: "message.received",
    entity_kind: "message",
    entity_id: "msg-2",
    payload,
    metadata: {},
  } as unknown as EventRow;
}

/** Admin de mentira: registra os `rpc` e responde a consulta de conversas/mensagens. */
function fakeAdmin(opts: {
  reservou?: boolean;
  erroNaReserva?: boolean;
  conversa?: { id: string; service_revision: number } | null;
  mensagensAnteriores?: number;
}) {
  const rpc = vi.fn(async (nome: string) => {
    if (nome === "fn_automacao_reservar") {
      return opts.erroNaReserva ? { data: null, error: { message: "fora" } } : { data: opts.reservou ?? true, error: null };
    }
    return { data: null, error: null };
  });
  const from = vi.fn((tabela: string) => {
    const q: Record<string, unknown> = {};
    const cadeia = () => q;
    for (const m of ["select", "eq", "neq", "order", "limit"]) q[m] = vi.fn(cadeia);
    q.maybeSingle = vi.fn(async () => ({ data: tabela === "conversations" ? (opts.conversa ?? null) : null, error: null }));
    q.then = (res: (v: unknown) => unknown) =>
      Promise.resolve({
        data: Array.from({ length: opts.mensagensAnteriores ?? 0 }, (_, i) => ({ id: `m${i}` })),
        error: null,
      }).then(res);
    return q;
  });
  return { admin: { rpc, from } as unknown as SupabaseClient, rpc };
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
    expect(rpc).toHaveBeenCalledWith("fn_automacao_reservar", expect.objectContaining({ p_scope: "contato", p_contact: "c-1" }));
  });

  it("uma vez por atendimento: escopo é a conversa + a revisão dela", async () => {
    const { admin, rpc } = fakeAdmin({ conversa: { id: "conv-9", service_revision: 3 } });
    await reservarVezDaRegra(
      admin,
      evento({ conversation_id: "conv-9" }),
      { id: "r1", run_frequency: "once_per_attendance" },
      CONTEXTO,
    );
    expect(rpc).toHaveBeenCalledWith("fn_automacao_reservar", expect.objectContaining({ p_scope: "atendimento:conv-9:3" }));
  });

  it("uma vez por atendimento sem conversa: vira uma vez por contato", async () => {
    const { admin, rpc } = fakeAdmin({ conversa: null });
    await reservarVezDaRegra(admin, evento(), { id: "r1", run_frequency: "once_per_attendance" }, CONTEXTO);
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

  it("reserva que não responde: falha FECHADA (não arrisca repetir)", async () => {
    const { admin } = fakeAdmin({ erroNaReserva: true });
    const r = await reservarVezDaRegra(admin, evento(), { id: "r1", run_frequency: "once_per_contact" }, CONTEXTO);
    expect(r.permitido).toBe(false);
  });

  it("liberar chama fn_automacao_liberar com o mesmo escopo", async () => {
    const { admin, rpc } = fakeAdmin({});
    const r = await reservarVezDaRegra(admin, evento(), { id: "r1", run_frequency: "once_per_contact" }, CONTEXTO);
    await r.liberar?.();
    expect(rpc).toHaveBeenLastCalledWith("fn_automacao_liberar", { p_rule: "r1", p_contact: "c-1", p_scope: "contato" });
  });
});

describe("nadaFoiFeito", () => {
  it("toda ação pulada ou falha → sim; alguma saiu ou ficou na fila → não", () => {
    expect(nadaFoiFeito([{ type: "a", status: "skipped" }, { type: "b", status: "failed" }] as never)).toBe(true);
    expect(nadaFoiFeito([{ type: "a", status: "success" }, { type: "b", status: "failed" }] as never)).toBe(false);
    expect(nadaFoiFeito([{ type: "a", status: "postponed" }] as never)).toBe(false);
    expect(nadaFoiFeito([])).toBe(false);
  });
});

describe("primeiroContato", () => {
  it("nenhuma mensagem anterior do contato → sim", async () => {
    const { admin } = fakeAdmin({ mensagensAnteriores: 0 });
    expect(await primeiroContato(admin, evento({ contact_id: "c-1", message_id: "msg-2", direction: "inbound" }))).toBe("sim");
  });
  it("já tinha escrito antes → nao", async () => {
    const { admin } = fakeAdmin({ mensagensAnteriores: 1 });
    expect(await primeiroContato(admin, evento({ contact_id: "c-1", message_id: "msg-2", direction: "inbound" }))).toBe("nao");
  });
  it("mensagem que saiu (outbound) não é contato do cliente", async () => {
    const { admin } = fakeAdmin({});
    expect(await primeiroContato(admin, evento({ contact_id: "c-1", message_id: "msg-2", direction: "outbound" }))).toBeNull();
  });
});

describe("frequência padrão por gatilho", () => {
  it("mensagem recebida → uma vez por atendimento; o resto → toda vez", () => {
    expect(frequenciaPadraoDoGatilho("message.received")).toBe("once_per_attendance");
    expect(frequenciaPadraoDoGatilho("lead.created")).toBe("every_time");
  });
});
