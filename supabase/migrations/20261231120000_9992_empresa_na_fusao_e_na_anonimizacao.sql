-- manifest: SempreCRM: juntar fichas leva a empresa (e a pessoa) da absorvida para a ficha que não tem; anonimizar solta `contacts.company_id`.
--
-- Número 9992 pelo mesmo motivo da 9990: longe do teto do original.
--
-- Gatilho, e não mais um passo em `fn_mesclar_contatos` e
-- `fn_lgpd_cascade_redact_contact`: o original reescreve o corpo inteiro das duas
-- com frequência, e o passo sumiria na junção seguinte (a razão da 0449).
--
--   • Fusão: a ficha que fica MANDA; só herda o que não tem. `person_id` vai junto
--     porque a empresa do contato também chega por ela.
--   • Anonimização: ficha anonimizada nunca guarda empresa, nem se alguém gravar
--     depois. O vínculo da PESSOA (já sem nome) com a empresa fica, como na 0449.
--
-- Fusões antigas não são refeitas: não dá para separar a empresa perdida da que
-- alguém desvinculou de propósito.

create or replace function public.fn_contato_anonimizado_sem_empresa()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.company_id := null;
  return new;
end;
$$;
revoke execute on function public.fn_contato_anonimizado_sem_empresa() from public, anon, authenticated;

drop trigger if exists trg_contato_anonimizado_sem_empresa on public.contacts;
create trigger trg_contato_anonimizado_sem_empresa
  before insert or update of is_anonymized, company_id on public.contacts
  for each row
  when (new.is_anonymized is true and new.company_id is not null)
  execute function public.fn_contato_anonimizado_sem_empresa();

-- Quem foi anonimizado antes desta versão.
update public.contacts set company_id = null
 where is_anonymized and company_id is not null;

create or replace function public.fn_fusao_leva_empresa()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- As absorvidas da MESMA fusão (`merged_at`), na ordem de `fn_mesclar_contatos`.
  update public.contacts p
     set company_id = coalesce(p.company_id, (
           select c.company_id from public.contacts c
            where c.organization_id = p.organization_id and c.is_merged_into = p.id
              and c.merged_at = new.merged_at and c.company_id is not null
            order by c.created_at, c.id limit 1)),
         person_id = coalesce(p.person_id, (
           select c.person_id from public.contacts c
            where c.organization_id = p.organization_id and c.is_merged_into = p.id
              and c.merged_at = new.merged_at and c.person_id is not null
            order by c.created_at, c.id limit 1))
   where p.id = new.is_merged_into
     and p.organization_id = new.organization_id
     and not p.is_anonymized
     and ((p.company_id is null and new.company_id is not null)
       or (p.person_id is null and new.person_id is not null));
  return null;
end;
$$;
revoke execute on function public.fn_fusao_leva_empresa() from public, anon, authenticated;

drop trigger if exists trg_fusao_leva_empresa on public.contacts;
create trigger trg_fusao_leva_empresa
  after update of is_merged_into on public.contacts
  for each row
  when (old.is_merged_into is null and new.is_merged_into is not null
        and (new.company_id is not null or new.person_id is not null))
  execute function public.fn_fusao_leva_empresa();
