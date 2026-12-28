import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ apiClient: { get } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { EmpresaDoContato } from "./EmpresaDoContato";

const resposta = (status: number, corpo: unknown) =>
  new Response(JSON.stringify(corpo), { status });

function montar(podeEditar = true) {
  const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={cliente}>
      <EmpresaDoContato contactId="c1" podeEditar={podeEditar} variante="painel" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  get.mockReset();
  get.mockResolvedValue({ data: { empresas: [] } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("EmpresaDoContato", () => {
  it("mostra empresa, cargo e colegas; sem permissão não há botão", async () => {
    get.mockResolvedValue({
      data: {
        empresas: [
          {
            id: "e1",
            nome: "Padaria X",
            direta: true,
            job_title: "Compras",
            is_decision_maker: false,
            colegas: [
              { id: "c2", name: "João", display_name: null, phone_number: null, job_title: null },
            ],
            total_de_colegas: 1,
          },
        ],
      },
    });
    montar(false);
    expect((await screen.findByRole("link", { name: "Padaria X" })).getAttribute("href")).toBe(
      "/app/companies/e1",
    );
    expect(screen.getByText("Compras")).toBeTruthy();
    expect(screen.getByRole("link", { name: "João" }).getAttribute("href")).toBe(
      "/app/contacts/c2",
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("falha de leitura não vira 'sem empresa'", async () => {
    get.mockRejectedValue(new Error("caiu"));
    montar();
    expect(await screen.findByText("Não consegui ler a empresa.")).toBeTruthy();
    expect(screen.queryByText("Sem empresa vinculada.")).toBeNull();
  });

  it("cria a empresa e vincula; se o vínculo falha, tentar de novo não cria outra", async () => {
    let recusar = true;
    const fetchFalso = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") return resposta(201, { data: { id: "nova" } });
      if (init?.method === "PATCH") {
        if (!recusar) return resposta(200, { data: {} });
        recusar = false;
        return resposta(500, { error: { message: "Caiu no meio." } });
      }
      return resposta(200, { data: [] });
    });
    vi.stubGlobal("fetch", fetchFalso);
    const u = userEvent.setup();
    montar();
    await u.click(await screen.findByRole("button", { name: "Vincular à empresa" }));
    await u.type(screen.getByPlaceholderText("Buscar empresa por nome ou CNPJ"), "Padaria X");
    const criar = await screen.findByRole("button", { name: "Criar empresa: Padaria X" });
    await u.click(criar);
    expect(await screen.findByText("Caiu no meio.")).toBeTruthy();
    await u.click(screen.getByRole("button", { name: "Criar empresa: Padaria X" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const chamadas = (metodo: string) =>
      fetchFalso.mock.calls.filter(([, i]) => i?.method === metodo);
    expect(chamadas("POST")).toHaveLength(1);
    expect(JSON.parse(chamadas("POST")[0]![1]!.body as string)).toEqual({
      trade_name: "Padaria X",
    });
    expect(chamadas("PATCH").map(([, i]) => i!.body)).toEqual([
      '{"company_id":"nova"}',
      '{"company_id":"nova"}',
    ]);
  });

  it("nome que já existe não vira segunda empresa", async () => {
    const fetchFalso = vi.fn(async (_url: string, _init?: RequestInit) =>
      resposta(200, {
        data: [{ id: "e1", trade_name: "Padaria X", legal_name: null, cnpj: null }],
      }),
    );
    vi.stubGlobal("fetch", fetchFalso);
    const u = userEvent.setup();
    montar();
    await u.click(await screen.findByRole("button", { name: "Vincular à empresa" }));
    await u.type(screen.getByPlaceholderText("Buscar empresa por nome ou CNPJ"), "padaria x");
    await u.click(await screen.findByRole("button", { name: "Criar empresa: padaria x" }));
    expect(await screen.findByText(/Já existe uma empresa com esse nome/)).toBeTruthy();
    expect(fetchFalso.mock.calls.some(([, i]) => i?.method === "POST")).toBe(false);
  });
});
