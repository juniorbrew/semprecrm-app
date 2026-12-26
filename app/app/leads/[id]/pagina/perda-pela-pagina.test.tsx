// app/app/leads/[id]/pagina/perda-pela-pagina.test.tsx
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";

import type { Pipeline, Stage } from "@/lib/kanban/types";
import type { Lead } from "@/lib/types/leads";

/**
 * PERDER O NEGÓCIO PELA PÁGINA INTEIRA (#4151).
 *
 * A página tem fiação própria para a janela de perda (`onConfirm` → `useMoveCard`),
 * separada da do quadro. Sem este caso, o detalhe de "Outro motivo" podia cair
 * no caminho só aqui e nada reprovaria.
 */

const { mutate } = vi.hoisted(() => ({ mutate: vi.fn() }));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useMoedaDaOrgAtiva: () => null }));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({ useAssignableMembers: () => ({ data: [] }) }));
vi.mock("@/hooks/kanban/useMoveCard", () => ({ useMoveCard: () => ({ mutate, isPending: false }) }));
// O dossiê tem suíte própria: aqui ele só precisa do fio que a página lhe entrega.
vi.mock("@/components/kanban/LeadDossier", () => ({
  LeadDossier: (p: { etapas: Stage[]; onMudarEtapa: (stageId: string) => void }) =>
    p.etapas.map((e) => (
      <button key={e.id} type="button" onClick={() => p.onMudarEtapa(e.id)}>
        {`mover para ${e.name}`}
      </button>
    )),
}));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(async () => ({ data: LEAD })) } }));

import { PaginaDoNegocio } from "./_pagina";

const LEAD = {
  id: "lead-1",
  pipeline_id: "funil-1",
  stage_id: "etapa-1",
  title: "Viagem Rio",
  status: "open",
  lost_reason: null,
  updated_at: "2026-11-08T12:00:00.000Z",
} as unknown as Lead;

const ETAPAS = [
  { id: "etapa-1", name: "Novo", is_lost: false },
  { id: "etapa-perda", name: "Perdido", is_lost: true },
] as unknown as Stage[];

it("“Outro motivo” com detalhe: o motivo e o texto saem no mesmo move", async () => {
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PaginaDoNegocio
        lead={LEAD}
        pipeline={{ id: "funil-1", settings: {} } as unknown as Pipeline}
        etapas={ETAPAS}
        voltarHref="/app/pipelines/funil-1"
      />
    </QueryClientProvider>,
  );

  await user.click(screen.getByRole("button", { name: "mover para Perdido" }));
  await user.click(await screen.findByRole("radio", { name: "Outro motivo" }));
  await user.type(screen.getByLabelText("Detalhe (opcional)"), "Mudou de cidade");
  await user.click(screen.getByRole("button", { name: "Confirmar" }));

  await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
  expect(mutate.mock.calls[0]?.[0]).toEqual({
    leadId: "lead-1",
    stageId: "etapa-perda",
    expectedUpdatedAt: LEAD.updated_at,
    lostReason: "other",
    lostReasonDetail: "Mudou de cidade",
  });
});
