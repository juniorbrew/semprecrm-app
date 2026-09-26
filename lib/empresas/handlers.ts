/**
 * Lógica das rotas de empresas-clientes (SempreCRM, migration 9001).
 *
 * Mesmo contrato dos handlers de `/api/v1/contacts`: recebem o client
 * (sessão, com RLS), o `HandlerCtx` (organização de fonte confiável — nunca
 * do corpo) e o input já validado; lançam `ApiError`. Toda consulta repete o
 * filtro por `organization_id` além da RLS (defesa em profundidade, e o
 * mesmo handler serve um client de serviço sem RLS).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { ApiError } from "@/lib/api/types";
import type { Actor, HandlerCtx } from "@/lib/api/handlers/types";
import { traduzir } from "@/lib/i18n/dicionario";

import type { CompanyCreate, CompanyListQuery, CompanyPatch, CompanyContactLink } from "./schemas";

type SB = SupabaseClient;

export const COMPANY_COLS =
  "id, organization_id, name, trade_name, cnpj, email, phone, website, address_line, city, state, postal_code, main_activity, notes, source, enriched_at, created_at, updated_at";

export interface Company {
  id: string;
  organization_id: string;
  name: string;
  trade_name: string | null;
  cnpj: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  address_line: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  main_activity: string | null;
  notes: string | null;
  source: "manual" | "cnpj" | "import";
  enriched_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CompanyListItem extends Company {
  contacts_count: number;
}

export interface CompanyContact {
  id: string;
  name: string | null;
  display_name: string | null;
  phone_number: string | null;
  email: string | null;
  is_primary: boolean;
}

export interface CompanyLead {
  id: string;
  title: string;
  status: string;
  value_cents: number | null;
  currency: string | null;
  pipeline_id: string;
  stage_id: string;
  updated_at: string;
}

export interface CompanyDetail {
  company: Company;
  contacts: CompanyContact[];
  leads: CompanyLead[];
}

export interface ContactCompany {
  company_id: string;
  is_primary: boolean;
  name: string;
  trade_name: string | null;
  cnpj: string | null;
  city: string | null;
  state: string | null;
}

function t(ctx: HandlerCtx, texto: string): string {
  return traduzir(texto, ctx.idioma ?? "pt-BR");
}

function ator(actor: Actor): { actorUserId: string | null; metadataActor: Record<string, unknown> } {
  if (actor.type === "user") return { actorUserId: actor.id, metadataActor: { actor_type: "user" } };
  return { actorUserId: null, metadataActor: { actor_type: actor.type, actor_id: actor.id } };
}

function naoEncontrada(ctx: HandlerCtx): ApiError {
  return new ApiError(404, "not_found", undefined, ctx.requestId, t(ctx, "Empresa não encontrada."));
}

function interno(ctx: HandlerCtx, message: string): ApiError {
  return new ApiError(500, "internal_error", undefined, ctx.requestId, message);
}

async function empresaExistenteComCnpj(sb: SB, orgId: string, cnpj: string): Promise<string | null> {
  const { data } = await sb
    .from("companies")
    .select("id")
    .eq("organization_id", orgId)
    .eq("cnpj", cnpj)
    .maybeSingle();
  return (data as { id: string } | null)?.id ?? null;
}

async function erroDeGravacao(
  sb: SB,
  ctx: HandlerCtx,
  err: { code?: string; message: string },
  cnpj: string | null | undefined,
): Promise<ApiError> {
  if (err.code === "23505" && cnpj) {
    const existente = await empresaExistenteComCnpj(sb, ctx.organization_id, cnpj);
    return new ApiError(
      409,
      "company_exists",
      existente ? { company_id: existente } : undefined,
      ctx.requestId,
      t(ctx, "Já existe uma empresa com este CNPJ nesta organização."),
    );
  }
  if (err.code === "23514") {
    return new ApiError(422, "validation_failed", undefined, ctx.requestId, t(ctx, "Dados inválidos."));
  }
  return interno(ctx, err.message);
}

/** Escapa `%`/`_`/`,`/`(`/`)` para o filtro `or` da PostgREST. */
function termoDeBusca(q: string): string {
  return q.replace(/[%_,()\\]/g, " ").trim();
}

// ---------------------------------------------------------------------------

export async function listCompaniesHandler(
  sb: SB,
  ctx: HandlerCtx,
  q: CompanyListQuery,
): Promise<{ companies: CompanyListItem[]; total: number }> {
  let query = sb
    .from("companies")
    .select(`${COMPANY_COLS}, contact_companies(count)`, { count: "exact" })
    .eq("organization_id", ctx.organization_id)
    .order("name", { ascending: true })
    .range(q.offset, q.offset + q.limit - 1);

  const termo = q.search ? termoDeBusca(q.search) : "";
  if (termo) {
    const digitos = termo.replace(/\D/g, "");
    const filtros = [`name.ilike.%${termo}%`, `trade_name.ilike.%${termo}%`];
    if (digitos.length >= 3) filtros.push(`cnpj.ilike.%${digitos}%`);
    query = query.or(filtros.join(","));
  }

  const { data, error, count } = await query;
  if (error) throw interno(ctx, error.message);

  const companies = ((data ?? []) as Array<Company & { contact_companies?: Array<{ count: number }> }>).map(
    ({ contact_companies, ...c }) => ({ ...c, contacts_count: contact_companies?.[0]?.count ?? 0 }),
  );
  return { companies, total: count ?? companies.length };
}

export async function createCompanyHandler(sb: SB, ctx: HandlerCtx, input: CompanyCreate): Promise<Company> {
  const a = ator(ctx.actor);
  const row = {
    organization_id: ctx.organization_id,
    created_by_user_id: a.actorUserId,
    name: input.name,
    trade_name: input.trade_name ?? null,
    cnpj: input.cnpj ?? null,
    email: input.email ?? null,
    phone: input.phone ?? null,
    website: input.website ?? null,
    address_line: input.address_line ?? null,
    city: input.city ?? null,
    state: input.state ? input.state.toUpperCase() : null,
    postal_code: input.postal_code ?? null,
    main_activity: input.main_activity ?? null,
    notes: input.notes ?? null,
    source: input.source,
    enriched_at: input.source === "cnpj" ? new Date().toISOString() : null,
  };

  const { data, error } = await sb.from("companies").insert(row).select(COMPANY_COLS).single();
  if (error) throw await erroDeGravacao(sb, ctx, error, row.cnpj);
  const company = data as Company;

  await audit({
    action: "company.created",
    actorUserId: a.actorUserId,
    organizationId: ctx.organization_id,
    resourceType: "company",
    resourceId: company.id,
    requestId: ctx.requestId,
    metadata: { ...a.metadataActor, source: company.source, has_cnpj: !!company.cnpj },
  });
  return company;
}

export async function getCompanyHandler(sb: SB, ctx: HandlerCtx, id: string): Promise<CompanyDetail> {
  const { data, error } = await sb
    .from("companies")
    .select(COMPANY_COLS)
    .eq("id", id)
    .eq("organization_id", ctx.organization_id)
    .maybeSingle();
  if (error) throw interno(ctx, error.message);
  if (!data) throw naoEncontrada(ctx);

  const [links, leads] = await Promise.all([
    sb
      .from("contact_companies")
      .select("is_primary, created_at, contact:contacts(id, name, display_name, phone_number, email)")
      .eq("organization_id", ctx.organization_id)
      .eq("company_id", id)
      .order("created_at", { ascending: true }),
    sb
      .from("crm_leads")
      .select("id, title, status, value_cents, currency, pipeline_id, stage_id, updated_at")
      .eq("organization_id", ctx.organization_id)
      .eq("company_id", id)
      .order("updated_at", { ascending: false })
      .limit(100),
  ]);
  if (links.error) throw interno(ctx, links.error.message);
  if (leads.error) throw interno(ctx, leads.error.message);

  type Link = { is_primary: boolean; contact: Omit<CompanyContact, "is_primary"> | null };
  const contacts = ((links.data ?? []) as unknown as Link[])
    .filter((l) => l.contact)
    .map((l) => ({ ...(l.contact as Omit<CompanyContact, "is_primary">), is_primary: l.is_primary }));

  return { company: data as Company, contacts, leads: (leads.data ?? []) as CompanyLead[] };
}

export async function updateCompanyHandler(
  sb: SB,
  ctx: HandlerCtx,
  id: string,
  input: CompanyPatch,
): Promise<Company> {
  const a = ator(ctx.actor);
  const patch: Record<string, unknown> = { ...input };
  if (typeof patch.state === "string") patch.state = (patch.state as string).toUpperCase();

  const { data, error } = await sb
    .from("companies")
    .update(patch)
    .eq("id", id)
    .eq("organization_id", ctx.organization_id)
    .select(COMPANY_COLS)
    .maybeSingle();
  if (error) throw await erroDeGravacao(sb, ctx, error, input.cnpj);
  if (!data) throw naoEncontrada(ctx);

  await audit({
    action: "company.updated",
    actorUserId: a.actorUserId,
    organizationId: ctx.organization_id,
    resourceType: "company",
    resourceId: id,
    requestId: ctx.requestId,
    metadata: { ...a.metadataActor, fields: Object.keys(input) },
  });
  return data as Company;
}

export async function deleteCompanyHandler(sb: SB, ctx: HandlerCtx, id: string): Promise<{ id: string }> {
  const a = ator(ctx.actor);
  const { data, error } = await sb
    .from("companies")
    .delete()
    .eq("id", id)
    .eq("organization_id", ctx.organization_id)
    .select("id")
    .maybeSingle();
  if (error) throw interno(ctx, error.message);
  if (!data) throw naoEncontrada(ctx);

  await audit({
    action: "company.deleted",
    actorUserId: a.actorUserId,
    organizationId: ctx.organization_id,
    resourceType: "company",
    resourceId: id,
    requestId: ctx.requestId,
    metadata: { ...a.metadataActor },
  });
  return { id };
}

// ── contatos da empresa ─────────────────────────────────────────────────────

async function garantirEmpresa(sb: SB, ctx: HandlerCtx, companyId: string): Promise<void> {
  const { data, error } = await sb
    .from("companies")
    .select("id")
    .eq("id", companyId)
    .eq("organization_id", ctx.organization_id)
    .maybeSingle();
  if (error) throw interno(ctx, error.message);
  if (!data) throw naoEncontrada(ctx);
}

/** Tira a marca de principal das OUTRAS empresas do contato (antes de marcar uma). */
async function soltarPrincipal(sb: SB, ctx: HandlerCtx, contactId: string): Promise<void> {
  const { error } = await sb
    .from("contact_companies")
    .update({ is_primary: false })
    .eq("organization_id", ctx.organization_id)
    .eq("contact_id", contactId)
    .eq("is_primary", true);
  if (error) throw interno(ctx, error.message);
}

function jaEstaNaEmpresa(ctx: HandlerCtx): ApiError {
  return new ApiError(409, "state_conflict", undefined, ctx.requestId, t(ctx, "Este contato já está nesta empresa."));
}

export async function linkContactHandler(
  sb: SB,
  ctx: HandlerCtx,
  companyId: string,
  input: CompanyContactLink,
): Promise<{ contact_id: string; company_id: string; is_primary: boolean }> {
  const a = ator(ctx.actor);
  await garantirEmpresa(sb, ctx, companyId);

  // A primeira empresa do contato já nasce principal.
  const { count, error: countErr } = await sb
    .from("contact_companies")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", ctx.organization_id)
    .eq("contact_id", input.contact_id);
  if (countErr) throw interno(ctx, countErr.message);
  // Confere o vínculo ANTES de soltar a principal: um 409 depois do update
  // deixaria o contato sem empresa principal.
  const { data: jaLigado, error: ligErr } = await sb
    .from("contact_companies")
    .select("id")
    .eq("organization_id", ctx.organization_id)
    .eq("contact_id", input.contact_id)
    .eq("company_id", companyId)
    .maybeSingle();
  if (ligErr) throw interno(ctx, ligErr.message);
  if (jaLigado) throw jaEstaNaEmpresa(ctx);

  const principal = input.is_primary || (count ?? 0) === 0;
  if (principal) await soltarPrincipal(sb, ctx, input.contact_id);

  const { error } = await sb.from("contact_companies").insert({
    organization_id: ctx.organization_id,
    contact_id: input.contact_id,
    company_id: companyId,
    is_primary: principal,
  });
  if (error) {
    if (error.code === "23505") throw jaEstaNaEmpresa(ctx);
    if (error.code === "PT404") {
      throw new ApiError(404, "not_found", undefined, ctx.requestId, t(ctx, "Contato não encontrado."));
    }
    throw interno(ctx, error.message);
  }

  await audit({
    action: "company.contact_linked",
    actorUserId: a.actorUserId,
    organizationId: ctx.organization_id,
    resourceType: "company",
    resourceId: companyId,
    requestId: ctx.requestId,
    metadata: { ...a.metadataActor, contact_id: input.contact_id, is_primary: principal },
  });
  return { contact_id: input.contact_id, company_id: companyId, is_primary: principal };
}

export async function setPrimaryCompanyHandler(
  sb: SB,
  ctx: HandlerCtx,
  companyId: string,
  contactId: string,
): Promise<{ contact_id: string; company_id: string; is_primary: true }> {
  const a = ator(ctx.actor);
  const { data: link, error: linkErr } = await sb
    .from("contact_companies")
    .select("id")
    .eq("organization_id", ctx.organization_id)
    .eq("company_id", companyId)
    .eq("contact_id", contactId)
    .maybeSingle();
  if (linkErr) throw interno(ctx, linkErr.message);
  if (!link) throw naoEncontrada(ctx);

  await soltarPrincipal(sb, ctx, contactId);
  const { error } = await sb
    .from("contact_companies")
    .update({ is_primary: true })
    .eq("id", (link as { id: string }).id);
  if (error) throw interno(ctx, error.message);

  await audit({
    action: "company.contact_primary_set",
    actorUserId: a.actorUserId,
    organizationId: ctx.organization_id,
    resourceType: "company",
    resourceId: companyId,
    requestId: ctx.requestId,
    metadata: { ...a.metadataActor, contact_id: contactId },
  });
  return { contact_id: contactId, company_id: companyId, is_primary: true };
}

export async function unlinkContactHandler(
  sb: SB,
  ctx: HandlerCtx,
  companyId: string,
  contactId: string,
): Promise<{ contact_id: string; company_id: string }> {
  const a = ator(ctx.actor);
  const { data, error } = await sb
    .from("contact_companies")
    .delete()
    .eq("organization_id", ctx.organization_id)
    .eq("company_id", companyId)
    .eq("contact_id", contactId)
    .select("is_primary")
    .maybeSingle();
  if (error) throw interno(ctx, error.message);
  if (!data) throw naoEncontrada(ctx);

  // Saiu a principal: a empresa mais antiga que sobrou assume.
  if ((data as { is_primary: boolean }).is_primary) {
    const { data: resto } = await sb
      .from("contact_companies")
      .select("id")
      .eq("organization_id", ctx.organization_id)
      .eq("contact_id", contactId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (resto) {
      await sb.from("contact_companies").update({ is_primary: true }).eq("id", (resto as { id: string }).id);
    }
  }

  await audit({
    action: "company.contact_unlinked",
    actorUserId: a.actorUserId,
    organizationId: ctx.organization_id,
    resourceType: "company",
    resourceId: companyId,
    requestId: ctx.requestId,
    metadata: { ...a.metadataActor, contact_id: contactId },
  });
  return { contact_id: contactId, company_id: companyId };
}

export async function companiesOfContactHandler(
  sb: SB,
  ctx: HandlerCtx,
  contactId: string,
): Promise<ContactCompany[]> {
  const { data, error } = await sb
    .from("contact_companies")
    .select("is_primary, created_at, company:companies(id, name, trade_name, cnpj, city, state)")
    .eq("organization_id", ctx.organization_id)
    .eq("contact_id", contactId)
    .order("is_primary", { ascending: false })
    .order("created_at", { ascending: true });
  if (error) throw interno(ctx, error.message);

  type Row = {
    is_primary: boolean;
    company: { id: string; name: string; trade_name: string | null; cnpj: string | null; city: string | null; state: string | null } | null;
  };
  return ((data ?? []) as unknown as Row[])
    .filter((r) => r.company)
    .map((r) => ({
      company_id: r.company!.id,
      is_primary: r.is_primary,
      name: r.company!.name,
      trade_name: r.company!.trade_name,
      cnpj: r.company!.cnpj,
      city: r.company!.city,
      state: r.company!.state,
    }));
}
