-- ============================================================================
-- 9001 — Empresas (clientes B2B) com vários contatos — SempreCRM
-- ============================================================================
--
-- Faixa 9000+: migrations do SempreCRM. O upstream numera em sequência
-- (0001…04xx); uma faixa própria nunca disputa número nem carimbo com a
-- próxima atualização dele (as cercas só exigem NNNN e carimbo únicos).
--
-- O que muda:
--   1. `companies` — o cliente pessoa jurídica: razão social, fantasia, CNPJ
--      (14 dígitos, único por organização quando informado), contato
--      comercial, endereço e atividade (preenchidos pela BrasilAPI quando o
--      CNPJ é consultado — `source = 'cnpj'`).
--   2. `contact_companies` — N:N entre contato e empresa. Um contato pode
--      estar em várias empresas (o contador que atende três clientes) e UMA
--      delas é a principal (índice parcial único).
--   3. `crm_leads.company_id` — o negócio pode ser da empresa, além do
--      contato; `on delete set null` para apagar a empresa não levar o funil.
--
-- Nomes: no produto, "empresa" é também o TENANT (`organizations`, "Sua
-- empresa"). No banco e no código esta entidade é `companies`; na tela ela
-- aparece como "Empresas (clientes)".
--
-- Tenancy: `organization_id` em toda linha, RLS com o molde de `contacts`
-- (`tenant_isolation_*_all`) e um gatilho que só deixa ligar contato,
-- empresa e negócio da MESMA organização (a FK não passa pela RLS). Erro
-- genérico `PT404`, sem dizer se o id existe noutra organização — o desenho
-- da 0403.
--
-- LGPD: `contact_companies` só guarda a LIGAÇÃO (nenhum dado pessoal) e tem
-- `on delete cascade` para o contato; `companies` é dado de pessoa jurídica
-- e não tem FK para `contacts`. A decisão de MANTER a ligação está escrita no
-- catálogo de `tests/invariants/lgpd-redact-unificado-alcanca-pelo-catalogo`.
--
-- Idempotente: o mesmo corpo vai no apêndice do `supabase/baseline.sql`,
-- antes da VARREDURA anon.
-- ============================================================================

-- 1 · companies --------------------------------------------------------------
create table if not exists public.companies (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references public.organizations(id) on delete cascade,
  name               text not null,
  trade_name         text,
  cnpj               text,
  email              text,
  phone              text,
  website            text,
  address_line       text,
  city               text,
  state              text,
  postal_code        text,
  main_activity      text,
  notes              text,
  source             text not null default 'manual',
  enriched_at        timestamptz,
  created_by_user_id uuid,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

alter table public.companies drop constraint if exists companies_name_not_blank;
alter table public.companies add constraint companies_name_not_blank
  check (length(btrim(name)) > 0);
alter table public.companies drop constraint if exists companies_cnpj_digits;
alter table public.companies add constraint companies_cnpj_digits
  check (cnpj is null or cnpj ~ '^[0-9]{14}$');
alter table public.companies drop constraint if exists companies_source_check;
alter table public.companies add constraint companies_source_check
  check (source in ('manual', 'cnpj', 'import'));

create unique index if not exists companies_org_cnpj_unique
  on public.companies (organization_id, cnpj) where cnpj is not null;
create index if not exists companies_org_name_idx
  on public.companies (organization_id, lower(name));

comment on table public.companies is
  'Empresa-cliente (pessoa jurídica) do CRM — SempreCRM, migration 9001. Não confundir com organizations (o tenant). CNPJ só dígitos, único por organização.';

drop trigger if exists trg_companies_updated_at on public.companies;
create trigger trg_companies_updated_at
  before update on public.companies
  for each row execute function public.fn_touch_updated_at();

-- 2 · contact_companies ------------------------------------------------------
create table if not exists public.contact_companies (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  contact_id      uuid not null references public.contacts(id) on delete cascade,
  company_id      uuid not null references public.companies(id) on delete cascade,
  is_primary      boolean not null default false,
  created_at      timestamptz not null default now()
);

alter table public.contact_companies drop constraint if exists contact_companies_unique;
alter table public.contact_companies add constraint contact_companies_unique
  unique (contact_id, company_id);

create unique index if not exists contact_companies_one_primary
  on public.contact_companies (contact_id) where is_primary;
create index if not exists contact_companies_company_idx
  on public.contact_companies (company_id);

comment on table public.contact_companies is
  'Contato ↔ empresa-cliente (N:N), com no máximo UMA principal por contato — SempreCRM, migration 9001. Só a ligação: nenhum dado pessoal.';

-- 3 · crm_leads.company_id ---------------------------------------------------
alter table public.crm_leads
  add column if not exists company_id uuid references public.companies(id) on delete set null;

create index if not exists crm_leads_company_idx
  on public.crm_leads (company_id) where company_id is not null;

comment on column public.crm_leads.company_id is
  'Empresa-cliente do negócio (SempreCRM, migration 9001). Opcional; da mesma organização (gatilho trg_empresa_cliente_da_propria_org).';

-- 4 · só liga o que é da própria organização ---------------------------------
create or replace function public.fn_empresa_cliente_da_propria_org()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_table_name = 'contact_companies' then
    if not exists (
         select 1 from public.contacts c
          where c.id = new.contact_id and c.organization_id = new.organization_id)
       or not exists (
         select 1 from public.companies co
          where co.id = new.company_id and co.organization_id = new.organization_id)
    then
      raise exception 'Contato ou empresa não encontrado.' using errcode = 'PT404';
    end if;
    return new;
  end if;

  -- crm_leads: só confere quando a empresa (ou a organização) mudou.
  if new.company_id is not null
     and (tg_op = 'INSERT'
          or new.company_id is distinct from old.company_id
          or new.organization_id is distinct from old.organization_id)
     and not exists (
       select 1 from public.companies co
        where co.id = new.company_id and co.organization_id = new.organization_id)
  then
    raise exception 'Empresa não encontrada.' using errcode = 'PT404';
  end if;
  return new;
end;
$$;

revoke execute on function public.fn_empresa_cliente_da_propria_org() from public, anon, authenticated;

comment on function public.fn_empresa_cliente_da_propria_org() is
  'Gatilho de contact_companies e crm_leads (SempreCRM, migration 9001): contato, empresa-cliente e negócio só se ligam dentro da mesma organização. Erro genérico PT404.';

drop trigger if exists trg_empresa_cliente_da_propria_org on public.contact_companies;
create trigger trg_empresa_cliente_da_propria_org
  before insert or update of contact_id, company_id, organization_id on public.contact_companies
  for each row execute function public.fn_empresa_cliente_da_propria_org();

drop trigger if exists trg_empresa_cliente_da_propria_org on public.crm_leads;
create trigger trg_empresa_cliente_da_propria_org
  before insert or update of company_id, organization_id on public.crm_leads
  for each row execute function public.fn_empresa_cliente_da_propria_org();

-- 5 · RLS (molde de contacts) ------------------------------------------------
alter table public.companies enable row level security;
alter table public.contact_companies enable row level security;

drop policy if exists tenant_isolation_companies_all on public.companies;
drop policy if exists companies_select on public.companies;
create policy companies_select on public.companies for select
  using ((organization_id in (select public.fn_user_org_ids())) or public.fn_is_platform_admin());
-- escrita: viewer só lê; agent+ cadastra e vincula.
drop policy if exists companies_write on public.companies;
create policy companies_write on public.companies
  using (public.fn_is_platform_admin() or ((organization_id in (select public.fn_user_org_ids())) and public.fn_role_at_least(organization_id, 'agent')))
  with check (public.fn_is_platform_admin() or ((organization_id in (select public.fn_user_org_ids())) and public.fn_role_at_least(organization_id, 'agent')));

drop policy if exists tenant_isolation_contact_companies_all on public.contact_companies;
drop policy if exists contact_companies_select on public.contact_companies;
create policy contact_companies_select on public.contact_companies for select
  using ((organization_id in (select public.fn_user_org_ids())) or public.fn_is_platform_admin());
-- escrita: viewer só lê; agent+ cadastra e vincula.
drop policy if exists contact_companies_write on public.contact_companies;
create policy contact_companies_write on public.contact_companies
  using (public.fn_is_platform_admin() or ((organization_id in (select public.fn_user_org_ids())) and public.fn_role_at_least(organization_id, 'agent')))
  with check (public.fn_is_platform_admin() or ((organization_id in (select public.fn_user_org_ids())) and public.fn_role_at_least(organization_id, 'agent')));

revoke all on public.companies, public.contact_companies from anon;
grant select, insert, update, delete on public.companies, public.contact_companies to authenticated;
grant all on public.companies, public.contact_companies to service_role;

-- 6 · travas do suporte, depois de toda tabela nova (molde da 0292) ----------
do $f$ begin perform public.fn_aplicar_travas_de_suporte(); end $f$;

notify pgrst, 'reload schema';
