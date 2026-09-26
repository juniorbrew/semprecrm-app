"use client";
/**
 * Dados das empresas-clientes (SempreCRM, migration 9001). Os tipos vêm do
 * `import type` dos handlers: se a rota mudar de forma, quem lê aqui para de
 * compilar em vez de ler `undefined` (molde de hooks/contacts/useCreateContact).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import type {
  Company,
  CompanyDetail,
  CompanyListItem,
  ContactCompany,
} from "@/lib/empresas/handlers";
import type { DadosDoCnpj } from "@/lib/empresas/brasil-api";
import type { DadosDoCep } from "@/lib/empresas/cep";
import type { CompanyCreate, CompanyPatch } from "@/lib/empresas/schemas";

export type { Company, CompanyDetail, CompanyListItem, ContactCompany };

const LISTA = ["companies"] as const;

export function useEmpresas(search: string, limit = 50) {
  return useQuery({
    queryKey: [...LISTA, { search, limit }],
    queryFn: async () => {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (search) qs.set("search", search);
      return apiClient.get<{ data: CompanyListItem[]; meta?: { total?: number } }>(
        `/api/v1/companies?${qs.toString()}`,
      );
    },
  });
}

export function useEmpresa(id: string) {
  return useQuery({
    queryKey: ["company", id],
    enabled: Boolean(id),
    queryFn: async () => (await apiClient.get<{ data: CompanyDetail }>(`/api/v1/companies/${id}`)).data,
  });
}

export function useEmpresasDoContato(contactId: string) {
  return useQuery({
    queryKey: ["contact", contactId, "companies"],
    enabled: Boolean(contactId),
    queryFn: async () =>
      (await apiClient.get<{ data: ContactCompany[] }>(`/api/v1/contacts/${contactId}/companies`)).data,
  });
}

function useInvalidarEmpresas() {
  const qc = useQueryClient();
  return (companyId?: string, contactId?: string) => {
    qc.invalidateQueries({ queryKey: LISTA });
    if (companyId) qc.invalidateQueries({ queryKey: ["company", companyId] });
    if (contactId) qc.invalidateQueries({ queryKey: ["contact", contactId, "companies"] });
    else qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === "contact" && q.queryKey[2] === "companies" });
  };
}

export function useCriarEmpresa() {
  const invalidar = useInvalidarEmpresas();
  return useMutation({
    mutationFn: async (input: CompanyCreate) =>
      (await apiClient.post<{ data: Company }>("/api/v1/companies", input)).data,
    onError: showApiError,
    onSuccess: (c) => invalidar(c.id),
  });
}

export function useEditarEmpresa(id: string) {
  const invalidar = useInvalidarEmpresas();
  return useMutation({
    mutationFn: async (input: CompanyPatch) =>
      (await apiClient.patch<{ data: Company }>(`/api/v1/companies/${id}`, input)).data,
    onError: showApiError,
    onSuccess: () => invalidar(id),
  });
}

export function useApagarEmpresa(id: string) {
  const invalidar = useInvalidarEmpresas();
  return useMutation({
    mutationFn: async () => apiClient.delete<{ data: { id: string } }>(`/api/v1/companies/${id}`),
    onError: showApiError,
    onSuccess: () => invalidar(id),
  });
}

export function useVincularContato(companyId: string) {
  const invalidar = useInvalidarEmpresas();
  return useMutation({
    mutationFn: async (input: { contact_id: string; is_primary?: boolean }) =>
      apiClient.post(`/api/v1/companies/${companyId}/contacts`, input),
    onError: showApiError,
    onSuccess: (_r, input) => invalidar(companyId, input.contact_id),
  });
}

export function useTornarPrincipal() {
  const invalidar = useInvalidarEmpresas();
  return useMutation({
    mutationFn: async ({ companyId, contactId }: { companyId: string; contactId: string }) =>
      apiClient.patch(`/api/v1/companies/${companyId}/contacts/${contactId}`, { is_primary: true }),
    onError: showApiError,
    onSuccess: (_r, v) => invalidar(v.companyId, v.contactId),
  });
}

export function useDesvincularContato() {
  const invalidar = useInvalidarEmpresas();
  return useMutation({
    mutationFn: async ({ companyId, contactId }: { companyId: string; contactId: string }) =>
      apiClient.delete(`/api/v1/companies/${companyId}/contacts/${contactId}`),
    onError: showApiError,
    onSuccess: (_r, v) => invalidar(v.companyId, v.contactId),
  });
}

/** Consulta o CNPJ (BrasilAPI). Sem toast: quem chama mostra o motivo no campo. */
export function useConsultarCnpj() {
  return useMutation({
    mutationFn: async (cnpj: string) =>
      (
        await apiClient.get<{ data: DadosDoCnpj & { existing_company_id: string | null } }>(
          `/api/v1/companies/cnpj/${encodeURIComponent(cnpj)}`,
          // O servidor tenta até três fontes (5s cada): o prazo padrão de 10s
          // cortaria a terceira e o cliente repetiria a cadeia inteira.
          { timeoutMs: 20_000 },
        )
      ).data,
  });
}

/** Consulta o CEP (ViaCEP/BrasilAPI). Sem toast: quem chama mostra o motivo no campo. */
export function useConsultarCep() {
  return useMutation({
    mutationFn: async (cep: string) =>
      (
        await apiClient.get<{ data: DadosDoCep }>(`/api/v1/companies/cep/${encodeURIComponent(cep)}`, {
          timeoutMs: 15_000,
        })
      ).data,
  });
}
