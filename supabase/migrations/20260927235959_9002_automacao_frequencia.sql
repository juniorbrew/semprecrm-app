-- ============================================================================
-- 9002 — Frequência das automações — SempreCRM
-- ============================================================================
--
-- Faixa 9000+: migrations do SempreCRM (ver 9001 e CUSTOMIZACOES.md).
--
-- O problema: `message.received` dispara a regra a CADA mensagem. A regra de
-- boas-vindas respondia toda mensagem do cliente com a mesma saudação. O
-- SempreCRM anterior resolvia com a frequência por regra (PR #22); aqui ela
-- entra no mesmo desenho, sem mudar nada do que o motor já faz por padrão.
--
-- O que muda:
--   1. `automation_rules.run_frequency` — `every_time` (o comportamento de
--      sempre, e o default: regra existente não muda), `once_per_contact`,
--      `once_per_attendance` (uma vez por atendimento: conversa + a
--      `service_revision` dela, que sobe quando a conversa reabre) e `cooldown`
--      (no máximo uma vez a cada `cooldown_hours`).
--   2. `automation_rule_guards` — a RESERVA (regra × contato × escopo). A
--      reserva é atômica (`insert … on conflict`) para dois eventos quase
--      simultâneos não passarem os dois. A mesma linha conta quantas vezes a
--      regra foi IGNORADA por já ter rodado (`skipped_count`, `last_skipped_at`):
--      é o registro honesto de "não rodou, e por quê", sem inflar
--      `automation_rule_runs` com uma linha por mensagem.
--   3. `fn_automacao_reservar` / `fn_automacao_liberar` — só o `service_role`
--      (o motor) chama. Liberar devolve a vez quando TODAS as ações falharam:
--      senão uma falha de envio gastaria a única vez do contato. A reserva de
--      um atendimento novo apaga as dos atendimentos anteriores da mesma regra
--      e contato (uma linha por regra × contato, não uma por conversa).
--
-- Por que não um status novo em `automation_rule_runs`: o CHECK de status é do
-- original e ele o reconstrói quando acrescenta valor. Uma linha nossa com
-- valor fora da lista dele faria a migration dele falhar no update.sh.
--
-- ORDEM DE DEPLOY: o banco antes do app (o update.sh já faz assim). O app novo
-- chama `fn_automacao_reservar` com `p_event`; num banco sem esta migration a
-- chamada não acha a função e o evento volta para a fila até o banco chegar.
--
-- Aditiva e idempotente; apêndice no `baseline.sql` antes da varredura anon.

-- 1 · frequência na regra -----------------------------------------------------
alter table public.automation_rules
  add column if not exists run_frequency text not null default 'every_time';
alter table public.automation_rules
  add column if not exists cooldown_hours numeric;

alter table public.automation_rules drop constraint if exists automation_rules_run_frequency_check;
alter table public.automation_rules add constraint automation_rules_run_frequency_check
  check (run_frequency in ('every_time', 'once_per_contact', 'once_per_attendance', 'cooldown'));

alter table public.automation_rules drop constraint if exists automation_rules_cooldown_hours_check;
alter table public.automation_rules add constraint automation_rules_cooldown_hours_check
  check (
    (run_frequency = 'cooldown' and cooldown_hours is not null and cooldown_hours >= 0.05 and cooldown_hours <= 720)
    or (run_frequency <> 'cooldown')
  );

comment on column public.automation_rules.run_frequency is
  'SempreCRM (9002). every_time = a cada evento (padrão); once_per_contact = uma vez por contato; '
  'once_per_attendance = uma vez por atendimento (conversa + service_revision); cooldown = no máximo '
  'uma vez a cada cooldown_hours.';

-- 2 · reservas ------------------------------------------------------------------
create table if not exists public.automation_rule_guards (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  rule_id         uuid not null references public.automation_rules(id) on delete cascade,
  contact_id      uuid not null references public.contacts(id) on delete cascade,
  scope_key       text not null,
  last_run_at     timestamptz not null default now(),
  skipped_count   integer not null default 0,
  last_skipped_at timestamptz,
  primary key (rule_id, contact_id, scope_key)
);

-- O evento que fez a reserva: a nova tentativa do MESMO evento a reconhece.
-- Sem FK: o event_log tem retenção própria, e a reserva sobrevive a ela.
alter table public.automation_rule_guards add column if not exists event_id uuid;

create index if not exists automation_rule_guards_org_skipped_idx
  on public.automation_rule_guards (organization_id, last_skipped_at desc)
  where last_skipped_at is not null;
create index if not exists automation_rule_guards_contact_idx
  on public.automation_rule_guards (contact_id);

comment on table public.automation_rule_guards is
  'SempreCRM (9002). Reserva de execução por regra × contato × escopo (frequência). '
  'skipped_count/last_skipped_at = quantas vezes a regra foi ignorada por já ter rodado.';

alter table public.automation_rule_guards enable row level security;

-- Leitura para quem é da organização (a aba Atividade mostra as ignoradas).
-- Escrita SÓ pelo motor (service_role, que passa por fora da RLS).
drop policy if exists automation_rule_guards_select on public.automation_rule_guards;
create policy automation_rule_guards_select on public.automation_rule_guards for select
  using ((organization_id in (select public.fn_user_org_ids())) or public.fn_is_platform_admin());

revoke all on public.automation_rule_guards from anon, authenticated;
grant select on public.automation_rule_guards to authenticated;
grant all on public.automation_rule_guards to service_role;

-- 3 · reservar / liberar --------------------------------------------------------
-- Devolve TRUE quando a regra pode rodar (reserva criada, ou o intervalo do
-- `cooldown` já passou) e FALSE quando já rodou para este escopo — e aí conta
-- a vez ignorada na mesma linha.
-- A assinatura anterior (sem o evento) não fica de pé ao lado desta.
drop function if exists public.fn_automacao_reservar(uuid, uuid, uuid, text, numeric);

create or replace function public.fn_automacao_reservar(
  p_org uuid,
  p_rule uuid,
  p_contact uuid,
  p_scope text,
  p_cooldown_hours numeric,
  p_event uuid default null
) returns boolean
language plpgsql
set search_path = public
as $$
declare
  v_ok boolean;
  v_conversa text;
  v_revisao bigint;
begin
  -- Escopo de atendimento = 'atendimento:<conversa>:<revisão>'. Só a MESMA
  -- conversa entra na conta: o contato pode estar em duas conversas (dois
  -- números da organização) e uma não pode apagar a vez da outra.
  if p_scope like 'atendimento:%' then
    v_conversa := split_part(p_scope, ':', 2);
    v_revisao := nullif(split_part(p_scope, ':', 3), '')::bigint;
    -- Evento atrasado de um atendimento que já acabou: recusa (e não conta
    -- como ignorada — ele é passado, não a regra repetindo).
    if exists (
      select 1 from public.automation_rule_guards
       where rule_id = p_rule and contact_id = p_contact
         and split_part(scope_key, ':', 1) = 'atendimento'
         and split_part(scope_key, ':', 2) = v_conversa
         and nullif(split_part(scope_key, ':', 3), '')::bigint > v_revisao
    ) then
      return false;
    end if;
    -- Atendimento novo aposenta as revisões ANTERIORES desta conversa: uma
    -- linha por regra × contato × conversa, não uma por atendimento para sempre.
    delete from public.automation_rule_guards
     where rule_id = p_rule and contact_id = p_contact
       and split_part(scope_key, ':', 1) = 'atendimento'
       and split_part(scope_key, ':', 2) = v_conversa
       and nullif(split_part(scope_key, ':', 3), '')::bigint < v_revisao;
  end if;

  insert into public.automation_rule_guards (organization_id, rule_id, contact_id, scope_key, last_run_at, event_id)
  values (p_org, p_rule, p_contact, p_scope, now(), p_event)
  on conflict (rule_id, contact_id, scope_key) do update
    set last_run_at = now(),
        event_id = p_event
    -- '-infinity' = vez devolvida (fn_automacao_liberar): pode reservar de novo.
    where public.automation_rule_guards.last_run_at = '-infinity'::timestamptz
       -- A MESMA tentativa voltando (o evento falhou ANTES de a regra agir e o
       -- dispatcher repetiu): a reserva é dela. Depois que a regra agiu, o motor
       -- CONFIRMA (fn_automacao_confirmar zera o event_id) e a nova tentativa do
       -- mesmo evento não repete a mensagem.
       or (p_event is not null and public.automation_rule_guards.event_id = p_event)
       or (p_cooldown_hours is not null
           and public.automation_rule_guards.last_run_at <= now() - make_interval(secs => p_cooldown_hours * 3600))
  returning true into v_ok;

  if v_ok then
    return true;
  end if;

  update public.automation_rule_guards
     set skipped_count = skipped_count + 1,
         last_skipped_at = now()
   where rule_id = p_rule and contact_id = p_contact and scope_key = p_scope;
  return false;
end;
$$;

-- A regra agiu: a reserva deixa de ser do evento (a nova tentativa dele, depois
-- de um tombo do worker, não pode repetir a mensagem).
create or replace function public.fn_automacao_confirmar(
  p_rule uuid,
  p_contact uuid,
  p_scope text
) returns void
language sql
set search_path = public
as $$
  update public.automation_rule_guards
     set event_id = null
   where rule_id = p_rule and contact_id = p_contact and scope_key = p_scope;
$$;

-- Todas as ações falharam: a vez volta. A linha fica (com a contagem de vezes
-- ignoradas) e só a hora vira '-infinity', que a reserva aceita de novo. Apagar
-- a linha perderia a contagem mostrada na Atividade.
create or replace function public.fn_automacao_liberar(
  p_rule uuid,
  p_contact uuid,
  p_scope text
) returns void
language sql
set search_path = public
as $$
  update public.automation_rule_guards
     set last_run_at = '-infinity'::timestamptz
   where rule_id = p_rule and contact_id = p_contact and scope_key = p_scope;
$$;

revoke all on function public.fn_automacao_reservar(uuid, uuid, uuid, text, numeric, uuid) from public, anon, authenticated;
revoke all on function public.fn_automacao_liberar(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.fn_automacao_confirmar(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.fn_automacao_reservar(uuid, uuid, uuid, text, numeric, uuid) to service_role;
grant execute on function public.fn_automacao_liberar(uuid, uuid, text) to service_role;
grant execute on function public.fn_automacao_confirmar(uuid, uuid, text) to service_role;

-- 4 · travas do suporte, depois de toda tabela nova (molde da 0292) ----------
do $f$ begin perform public.fn_aplicar_travas_de_suporte(); end $f$;

notify pgrst, 'reload schema';
