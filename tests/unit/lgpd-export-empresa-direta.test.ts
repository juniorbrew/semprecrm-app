import { expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ admin: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mock.admin }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn() } }));
import { collectExportData } from "@/lib/lgpd/export-collector";
import { clienteEmMemoria } from "@/tests/helpers/coletor-em-memoria";

// SempreCRM: o contato ligado direto à empresa (sem pessoa) leva o vínculo na exportação.
it("a empresa ligada direto ao contato sai em b2b.vinculos", async () => {
  mock.admin.mockReturnValue(
    clienteEmMemoria({
      linhas: () => ({
        organizations: [
          { id: "org-a", legal_name: "Teste", display_name: "Teste", dpo_email: null },
        ],
        contacts: [
          {
            id: "c1",
            organization_id: "org-a",
            name: "Ana",
            person_id: null,
            company_id: "e1",
            created_at: "2026-09-15T00:00:00Z",
          },
        ],
      }),
    }),
  );
  const saida = await collectExportData({
    organizationId: "org-a",
    requestId: "r1",
    contactId: "c1",
    externalCustomerId: null,
  });
  expect(JSON.stringify(saida)).toContain('"company_id":"e1"');
});
