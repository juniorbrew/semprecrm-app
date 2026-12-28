/**
 * SempreCRM: a empresa de quem está falando, o vínculo direto contato → empresa
 * (`contacts.company_id`, o mesmo da prospecção) e o histórico da empresa.
 *
 * Toda leitura usa o cliente da SESSÃO: é a RLS de contatos, conversas e
 * negócios que decide o que cada atendente vê. Não troque pelo admin client.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";
import { audit } from "@/lib/audit";

type SB = SupabaseClient;

export const TETO_DE_COLEGAS = 5;
export const TETO_DO_HISTORICO = 20;
/** Ids por consulta: a lista vai no endereço da requisição ao banco. */
const IDS_POR_CONSULTA = 100;

function err(ctx: HandlerCtx, status: number, code: string, message: string): never {
  throw new ApiError(status, code, undefined, ctx.requestId, message);
}

export interface ContatoDaEmpresa {
  id: string;
  name: string | null;
  display_name: string | null;
  phone_number: string | null;
  job_title: string | null;
}

export interface EmpresaDoContato {
  id: string;
  nome: string | null;
  /** `true`: ligada direto ao contato. `false`: vem da pessoa ligada a ele. */
  direta: boolean;
  job_title: string | null;
  is_decision_maker: boolean;
  colegas: ContatoDaEmpresa[];
  total_de_colegas: number;
}

interface LinhaDeContato extends Omit<ContatoDaEmpresa, "job_title"> {
  person_id: string | null;
  company_id: string | null;
}

interface Vinculo {
  id: string;
  company_id: string;
  person_id: string;
  job_title: string | null;
  is_decision_maker: boolean | null;
  is_primary: boolean | null;
  created_at: string;
}

const COLUNAS_DO_VINCULO =
  "id, company_id, person_id, job_title, is_decision_maker, is_primary, created_at";

function emLotes(ids: string[]): string[][] {
  const lotes: string[][] = [];
  for (let i = 0; i < ids.length; i += IDS_POR_CONSULTA)
    lotes.push(ids.slice(i, i + IDS_POR_CONSULTA));
  return lotes;
}

/**
 * Os contatos de cada empresa: os ligados direto e os das pessoas dela, sem
 * repetir. Anonimizado, pessoal e fundido ficam de fora, como no card do funil.
 *
 * shortcut: até 1000 contatos por consulta (teto da API do banco), paginar se
 * uma empresa passar disso.
 */
async function contatosDasEmpresas(
  supabase: SB,
  ctx: HandlerCtx,
  companyIds: string[],
): Promise<Map<string, ContatoDaEmpresa[]>> {
  const { data: vinculos, error } = await supabase
    .from("company_people")
    .select(COLUNAS_DO_VINCULO)
    .eq("organization_id", ctx.organization_id)
    .in("company_id", companyIds);
  if (error) err(ctx, 500, "internal_error", error.message);
  const daEmpresa = (vinculos ?? []) as unknown as Vinculo[];

  const ler = async (coluna: "company_id" | "person_id", ids: string[]) => {
    const { data, error: falha } = await supabase
      .from("contacts")
      .select("id, name, display_name, phone_number, person_id, company_id")
      .eq("organization_id", ctx.organization_id)
      .in(coluna, ids)
      .eq("is_anonymized", false)
      .eq("is_personal", false)
      .is("is_merged_into", null)
      .order("name", { ascending: true })
      .order("id", { ascending: true });
    if (falha) err(ctx, 500, "internal_error", falha.message);
    return (data ?? []) as unknown as LinhaDeContato[];
  };
  const pessoas = [...new Set(daEmpresa.map((v) => v.person_id))];
  const lidos = await Promise.all([
    ler("company_id", companyIds),
    ...emLotes(pessoas).map((lote) => ler("person_id", lote)),
  ]);
  const contatos = [...new Map(lidos.flat().map((c) => [c.id, c])).values()];

  return new Map(
    companyIds.map((companyId) => {
      const cargo = new Map(
        daEmpresa.filter((v) => v.company_id === companyId).map((v) => [v.person_id, v.job_title]),
      );
      const deles = contatos
        .filter(
          (c) => c.company_id === companyId || (c.person_id !== null && cargo.has(c.person_id)),
        )
        .map(({ id, name, display_name, phone_number, person_id }) => ({
          id,
          name,
          display_name,
          phone_number,
          job_title: (person_id && cargo.get(person_id)) || null,
        }));
      return [companyId, deles];
    }),
  );
}

async function lerContato(supabase: SB, ctx: HandlerCtx, contactId: string) {
  const { data, error } = await supabase
    .from("contacts")
    .select("id, person_id, company_id, is_anonymized")
    .eq("organization_id", ctx.organization_id)
    .eq("id", contactId)
    .is("is_merged_into", null)
    .maybeSingle();
  if (error) err(ctx, 500, "internal_error", error.message);
  if (!data) err(ctx, 404, "not_found", "Contato não encontrado.");
  return data as {
    id: string;
    person_id: string | null;
    company_id: string | null;
    is_anonymized: boolean | null;
  };
}

/** As empresas do contato (a direta primeiro) e quem mais fala por cada uma. */
export async function empresasDoContatoHandler(
  supabase: SB,
  ctx: HandlerCtx,
  contactId: string,
): Promise<{ empresas: EmpresaDoContato[] }> {
  const contato = await lerContato(supabase, ctx, contactId);
  if (contato.is_anonymized) return { empresas: [] };

  let vinculos: Vinculo[] = [];
  if (contato.person_id) {
    const { data, error } = await supabase
      .from("company_people")
      .select(COLUNAS_DO_VINCULO)
      .eq("organization_id", ctx.organization_id)
      .eq("person_id", contato.person_id)
      // A mesma ordem do card do funil: a principal, depois a mais antiga.
      .order("is_primary", { ascending: false })
      .order("created_at", { ascending: true })
      .order("id", { ascending: true });
    if (error) err(ctx, 500, "internal_error", error.message);
    vinculos = (data ?? []) as unknown as Vinculo[];
  }

  const ids = [
    ...new Set([
      ...(contato.company_id ? [contato.company_id] : []),
      ...vinculos.map((v) => v.company_id),
    ]),
  ];
  if (ids.length === 0) return { empresas: [] };

  const [{ data: linhas, error }, contatos] = await Promise.all([
    supabase
      .from("companies")
      .select("id, trade_name, legal_name, cnpj")
      .eq("organization_id", ctx.organization_id)
      .in("id", ids),
    contatosDasEmpresas(supabase, ctx, ids),
  ]);
  if (error) err(ctx, 500, "internal_error", error.message);
  const porId = new Map((linhas ?? []).map((l) => [l.id as string, l]));

  return {
    empresas: ids.flatMap((id) => {
      const linha = porId.get(id);
      if (!linha) return [];
      const vinculo = vinculos.find((v) => v.company_id === id);
      const colegas = (contatos.get(id) ?? []).filter((c) => c.id !== contactId);
      return [
        {
          id,
          nome: (linha.trade_name || linha.legal_name || linha.cnpj || null) as string | null,
          direta: contato.company_id === id,
          job_title: vinculo?.job_title ?? null,
          is_decision_maker: Boolean(vinculo?.is_decision_maker),
          colegas: colegas.slice(0, TETO_DE_COLEGAS),
          total_de_colegas: colegas.length,
        },
      ];
    }),
  };
}

/** Liga o contato direto à empresa, troca a empresa ou desliga (`null`). */
export async function vincularContatoAEmpresaHandler(
  supabase: SB,
  ctx: HandlerCtx,
  actorUserId: string,
  contactId: string,
  companyId: string | null,
): Promise<{ company_id: string | null }> {
  const contato = await lerContato(supabase, ctx, contactId);
  if (contato.is_anonymized) {
    err(ctx, 422, "validation_failed", "Contato anonimizado não pode ser vinculado a uma empresa.");
  }
  if (contato.company_id === companyId) return { company_id: companyId };

  if (companyId) {
    const { data: empresa, error } = await supabase
      .from("companies")
      .select("id")
      .eq("organization_id", ctx.organization_id)
      .eq("id", companyId)
      .maybeSingle();
    if (error) err(ctx, 500, "internal_error", error.message);
    if (!empresa) err(ctx, 404, "not_found", "Empresa não encontrada.");
  }

  const { data, error } = await supabase
    .from("contacts")
    .update({ company_id: companyId })
    .eq("organization_id", ctx.organization_id)
    .eq("id", contactId)
    .select("id")
    .maybeSingle();
  if (error) err(ctx, 500, "internal_error", error.message);
  if (!data) err(ctx, 404, "not_found", "Contato não encontrado.");

  await audit({
    organizationId: ctx.organization_id,
    actorUserId,
    action: "contacts.company_linked",
    resourceType: "contacts",
    resourceId: contactId,
    requestId: ctx.requestId,
    metadata: { company_id: companyId, previous_company_id: contato.company_id },
  });
  return { company_id: companyId };
}

export interface ConversaDaEmpresa {
  id: string;
  status: string;
  last_message_at: string | null;
  last_message_preview: string | null;
  contato: ContatoDaEmpresa;
}

export interface NegocioDaEmpresa {
  id: string;
  title: string | null;
  status: string;
  value_cents: number | null;
  currency: string | null;
  updated_at: string;
  etapa: string | null;
  contato: ContatoDaEmpresa;
}

/** As conversas e os negócios mais recentes de todos os contatos da empresa. */
export async function historicoDaEmpresaHandler(
  supabase: SB,
  ctx: HandlerCtx,
  companyId: string,
): Promise<{ conversas: ConversaDaEmpresa[]; negocios: NegocioDaEmpresa[] }> {
  const { data: empresa, error } = await supabase
    .from("companies")
    .select("id")
    .eq("organization_id", ctx.organization_id)
    .eq("id", companyId)
    .maybeSingle();
  if (error) err(ctx, 500, "internal_error", error.message);
  if (!empresa) err(ctx, 404, "not_found", "Empresa não encontrada.");

  const contatos = (await contatosDasEmpresas(supabase, ctx, [companyId])).get(companyId) ?? [];
  const porId = new Map(contatos.map((c) => [c.id, c]));

  type Linha = Record<string, unknown> & { contact_id: string };
  const recentes = async (tabela: "conversations" | "crm_leads", colunas: string, data: string) => {
    const lotes = await Promise.all(
      emLotes([...porId.keys()]).map(async (ids) => {
        const { data: linhas, error: falha } = await supabase
          .from(tabela)
          .select(colunas)
          .eq("organization_id", ctx.organization_id)
          .in("contact_id", ids)
          .order(data, { ascending: false, nullsFirst: false })
          .limit(TETO_DO_HISTORICO);
        if (falha) err(ctx, 500, "internal_error", falha.message);
        return (linhas ?? []) as unknown as Linha[];
      }),
    );
    return lotes
      .flat()
      .sort((a, b) => String(b[data] ?? "").localeCompare(String(a[data] ?? "")))
      .slice(0, TETO_DO_HISTORICO);
  };

  const [conversas, negocios] = await Promise.all([
    recentes(
      "conversations",
      "id, contact_id, status, last_message_at, last_message_preview",
      "last_message_at",
    ),
    recentes(
      "crm_leads",
      "id, contact_id, title, status, value_cents, currency, updated_at, crm_stages!crm_leads_stage_id_fkey(name)",
      "updated_at",
    ),
  ]);

  return {
    conversas: conversas.map(({ contact_id, ...c }) => ({
      ...(c as unknown as Omit<ConversaDaEmpresa, "contato">),
      contato: porId.get(contact_id)!,
    })),
    negocios: negocios.map(({ contact_id, crm_stages, ...n }) => ({
      ...(n as unknown as Omit<NegocioDaEmpresa, "contato" | "etapa">),
      etapa: (crm_stages as { name?: string } | null)?.name ?? null,
      contato: porId.get(contact_id)!,
    })),
  };
}
