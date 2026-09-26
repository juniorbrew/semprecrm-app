/**
 * Cadastro de empresa: o CEP preenche o endereço (SempreCRM, empresas-clientes).
 *
 * O que a pessoa vê: digitou o 8º dígito do CEP, rua, bairro, cidade e UF
 * aparecem. E o que ela NÃO pode perder: o endereço que ela mesma digitou
 * (número, sala) e o que já veio do cadastro não são apagados por passar pelo
 * campo do CEP.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const consultarCep = vi.fn();
vi.mock("@/hooks/empresas/useEmpresas", () => ({
  useConsultarCep: () => ({ mutateAsync: consultarCep, isPending: false }),
  useConsultarCnpj: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCriarEmpresa: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useEditarEmpresa: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { CompanyFormDialog } from "@/components/empresas/CompanyFormDialog";
import type { Company } from "@/hooks/empresas/useEmpresas";

const PAULISTA = {
  postal_code: "01310100",
  street: "Avenida Paulista",
  neighborhood: "Bela Vista",
  city: "São Paulo",
  state: "SP",
};

beforeEach(() => {
  consultarCep.mockReset();
  consultarCep.mockResolvedValue(PAULISTA);
});
afterEach(() => cleanup());

const campo = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;

describe("CEP preenche o endereço", () => {
  it("o 8º dígito consulta e preenche rua, bairro, cidade e UF", async () => {
    render(<CompanyFormDialog open onOpenChange={() => {}} />);
    await userEvent.type(campo(/^CEP$/), "01310100");
    await waitFor(() => expect(campo(/^Endereço$/).value).toBe("Avenida Paulista, Bela Vista"));
    expect(campo(/^Cidade$/).value).toBe("São Paulo");
    expect(campo(/^UF$/).value).toBe("SP");
    expect(campo(/^CEP$/).value).toBe("01310-100");
    expect(consultarCep).toHaveBeenCalledTimes(1);
  });

  it("o endereço que a pessoa digitou antes não é apagado; cidade e UF vêm do CEP", async () => {
    render(<CompanyFormDialog open onOpenChange={() => {}} />);
    await userEvent.type(campo(/^Endereço$/), "Rua Augusta, 100, Sala 2");
    await userEvent.type(campo(/^CEP$/), "01310100");
    await waitFor(() => expect(campo(/^Cidade$/).value).toBe("São Paulo"));
    expect(campo(/^Endereço$/).value).toBe("Rua Augusta, 100, Sala 2");
  });

  it("CEP corrigido depois de digitar o número: rua, cidade e UF ficam juntas e a tela pede conferência", async () => {
    render(<CompanyFormDialog open onOpenChange={() => {}} />);
    await userEvent.type(campo(/^CEP$/), "01310100");
    await waitFor(() => expect(campo(/^Endereço$/).value).toBe("Avenida Paulista, Bela Vista"));
    await userEvent.type(campo(/^Endereço$/), " 1000");
    consultarCep.mockResolvedValue({
      postal_code: "80010000",
      street: "Rua XV de Novembro",
      neighborhood: "Centro",
      city: "Curitiba",
      state: "PR",
    });
    await userEvent.clear(campo(/^CEP$/));
    await userEvent.type(campo(/^CEP$/), "80010000");
    expect(await screen.findByText("O endereço digitado foi mantido. Confira se ele é deste CEP.")).toBeTruthy();
    expect(campo(/^Cidade$/).value).toBe("São Paulo");
    expect(campo(/^UF$/).value).toBe("SP");
  });

  it("editando: passar pelo CEP sem mudar não consulta nem apaga o número", async () => {
    const empresa = {
      id: "c1",
      name: "X",
      postal_code: "01310100",
      address_line: "Avenida Paulista, 1000, Bela Vista",
      city: "São Paulo",
      state: "SP",
    } as unknown as Company;
    render(<CompanyFormDialog open onOpenChange={() => {}} empresa={empresa} />);
    await userEvent.click(campo(/^CEP$/));
    await userEvent.tab();
    expect(consultarCep).not.toHaveBeenCalled();
    expect(campo(/^Endereço$/).value).toBe("Avenida Paulista, 1000, Bela Vista");
  });

  it("CEP que não existe mostra o motivo no campo", async () => {
    const { ApiError } = await import("@/lib/api/types");
    consultarCep.mockRejectedValue(new ApiError(404, "not_found", undefined, "r1", "CEP não encontrado."));
    render(<CompanyFormDialog open onOpenChange={() => {}} />);
    await userEvent.type(campo(/^CEP$/), "99999999");
    expect(await screen.findByText("CEP não encontrado.")).toBeTruthy();
  });
});
