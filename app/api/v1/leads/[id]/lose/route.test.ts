import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { encerraDemanda } from "@/lib/leads/encerramento";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
// O fecho tem suíte própria (`encerramento.test.ts`); aqui se mede o que a ROTA lhe entrega.
vi.mock("@/lib/leads/encerramento", () => ({ encerraDemanda: vi.fn() }));
vi.mock("@/lib/leads/activity-emitter", () => ({
  emitLeadActivity: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/lib/leads/activity-write-failure", () => ({
  registraFalhaDeAtividade: vi.fn(async () => undefined),
}));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";
const LEAD_ID = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER_ID },
    org: { orgId: ORG_ID },
  } as never);
  vi.mocked(createClient).mockResolvedValue({ from: vi.fn() } as never);
});

function request(body: string): NextRequest {
  return new NextRequest(`http://localhost/api/v1/leads/${LEAD_ID}/lose`, {
    method: "POST",
    body,
    headers: { "content-type": "application/json" },
  });
}

describe("POST /api/v1/leads/[id]/lose", () => {
  it("retorna lost_reason_required para body sem motivo", async () => {
    const { POST } = await import("./route");

    const response = await POST(request("{}"), { params: Promise.resolve({ id: LEAD_ID }) });

    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "lost_reason_required" },
    });
  });

  it("mantém body malformado como erro de JSON", async () => {
    const { POST } = await import("./route");

    const response = await POST(request("{"), { params: Promise.resolve({ id: LEAD_ID }) });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "body_malformed" },
    });
  });

  describe("o detalhe de “Outro motivo” vai para a linha do tempo, nunca para a coluna", () => {
    async function perder(corpo: Record<string, unknown>, jaEstava = false) {
      vi.mocked(encerraDemanda).mockResolvedValue({ lead: { id: LEAD_ID }, jaEstava });
      const { POST } = await import("./route");
      return POST(request(JSON.stringify(corpo)), { params: Promise.resolve({ id: LEAD_ID }) });
    }
    const entregueAoFecho = () => vi.mocked(encerraDemanda).mock.calls[0]?.[2];

    it("com detalhe: o motivo segue `other` e a frase leva o texto, aparado", async () => {
      const response = await perder({
        lost_reason: "other",
        lost_reason_detail: "  Mudou de cidade  ",
      });

      expect(response.status).toBe(200);
      expect(entregueAoFecho()).toMatchObject({
        motivo: "other",
        razaoNaTimeline: "Perdido — Outro motivo: Mudou de cidade",
      });
    });

    it("sem detalhe: a frase é a de sempre, com o código do motivo", async () => {
      expect((await perder({ lost_reason: "price" })).status).toBe(200);
      expect(entregueAoFecho()).toMatchObject({
        motivo: "price",
        razaoNaTimeline: "Perdido — price",
      });
    });

    it("o detalhe acompanha qualquer motivo, com o nome que a tela mostra", async () => {
      await perder({ lost_reason: "price", lost_reason_detail: "Achou 20% mais barato" });
      expect(entregueAoFecho()).toMatchObject({
        motivo: "price",
        razaoNaTimeline: "Perdido — Preço: Achou 20% mais barato",
      });
    });

    it("negócio JÁ perdido, com detalhe: 409, porque nada foi gravado e o texto sumiria calado", async () => {
      const response = await perder(
        { lost_reason: "other", lost_reason_detail: "Mudou de cidade" },
        true,
      );

      expect(response.status).toBe(409);
      await expect(response.json()).resolves.toMatchObject({ error: { code: "state_conflict" } });
    });

    it("negócio JÁ perdido, sem detalhe: segue idempotente, 200", async () => {
      expect((await perder({ lost_reason: "other" }, true)).status).toBe(200);
    });
  });
});

// Este teste isola o handler; autoridade de suporte é exercitada na suíte própria.
vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impersonate/support")>(),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));
