/**
 * Anonimizar a Maria não apaga o negócio do João em que ela é só pessoa relacionada (9991).
 *
 * Os controles seguram o outro lado: o negócio dela, e o que não tem titular, seguem redigidos.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const id = (n: number) => `9991aaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(1);
const MARIA = id(10);
const JOAO = id(11);
const DO_JOAO = id(20);
const DA_MARIA = id(21);
const SEM_TITULAR = id(22);

/** O texto que sobrou no negócio, na proposta de campo e no histórico sem dono próprio. */
const legivel = (lead: string) =>
  sql(`select concat_ws('|', l.title, l.description, l.custom_fields->>'obs', l.tags[1],
         (select p.motivo_recusa from lead_field_proposals p where p.lead_id = l.id),
         (select a.reason from crm_lead_activities a where a.lead_id = l.id and a.type = 'note'))
       from crm_leads l where l.id = '${lead}';`);

let contagens: Record<string, number>;

beforeAll(() => {
  const lead = (l: string, titular: string | null) => `
    insert into crm_leads (id, organization_id, pipeline_id, stage_id, contact_id, title, description, custom_fields, tags)
      values ('${l}', '${ORG}', '${id(2)}', '${id(3)}', ${titular ? `'${titular}'` : "null"},
              'Título', 'Descrição', '{"obs":"Campo"}', '{Etiqueta}');
    insert into lead_field_proposals (organization_id, lead_id, campo, valor_proposto, trecho, motivo_recusa, status, decided_at, expires_at)
      values ('${ORG}', '${l}', 'obs', '"X"', 'Trecho', 'Motivo', 'dismissed', now(), now() + interval '7 days');
    insert into crm_lead_activities (organization_id, lead_id, contact_id, type, source_module, reason)
      values ('${ORG}', '${l}', ${titular ? `'${titular}'` : "null"}, 'note', 'crm', 'Histórico');`;
  sql(`
    insert into organizations (id, slug, legal_name, display_name) values ('${ORG}', 'org-9991', 'Org', 'Org');
    insert into crm_pipelines (id, organization_id, name, slug) values ('${id(2)}', '${ORG}', 'Funil', 'funil');
    insert into crm_stages (id, organization_id, pipeline_id, name, slug, position)
      values ('${id(3)}', '${ORG}', '${id(2)}', 'Entrada', 'entrada', 1000);
    insert into contacts (id, organization_id, name, display_name)
      values ('${MARIA}', '${ORG}', 'Maria', 'Maria'), ('${JOAO}', '${ORG}', 'João', 'João');
    ${lead(DO_JOAO, JOAO)}
    ${lead(DA_MARIA, MARIA)}
    ${lead(SEM_TITULAR, null)}
    insert into crm_lead_activities (organization_id, lead_id, contact_id, type, source_module, reason)
      values ('${ORG}', '${DO_JOAO}', '${MARIA}', 'call', 'crm', 'Falou com a Maria');
    insert into channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
      values ('${id(30)}', '${ORG}', 'sessao-9991', '\\x00'::bytea);
    insert into conversations (id, organization_id, contact_id, channel_session_id, status) values
      ('${id(31)}', '${ORG}', '${MARIA}', '${id(30)}', 'open'),
      ('${id(32)}', '${ORG}', '${JOAO}', '${id(30)}', 'open');
    insert into crm_lead_activities (organization_id, lead_id, type, source_module, reason, payload)
      select '${ORG}', '${DO_JOAO}', 'handoff_triggered', 'ai', 'Motivo da passagem',
             jsonb_build_object('conversation_id', c)
        from unnest(array['${id(31)}', '${id(32)}']) c;
    insert into crm_lead_links (organization_id, lead_id, target_kind, target_id, link_kind) values
      ('${ORG}', '${DO_JOAO}', 'contact', '${MARIA}', 'related'),
      ('${ORG}', '${SEM_TITULAR}', 'contact', '${MARIA}', 'related');
  `);
  contagens = JSON.parse(
    sql(`select fn_lgpd_cascade_redact_contact('${ORG}', '${MARIA}', null) -> 'counts';`),
  ) as Record<string, number>;
});

describe("anonimizar poupa o negócio de outro titular", () => {
  it("o negócio do João fica inteiro", () => {
    expect(legivel(DO_JOAO)).toBe("Título|Descrição|Campo|Etiqueta|Motivo|Histórico");
    expect(sql(`select name from contacts where id = '${JOAO}';`)).toBe("João");
  });

  it("nele saem só as linhas de histórico da Maria: a marcada e a que nasceu da conversa dela", () => {
    expect(
      sql(
        `select reason is null from crm_lead_activities where lead_id = '${DO_JOAO}' and type = 'call';`,
      ),
    ).toBe("t");
    // A passagem para humano não grava `contact_id`; sobra só a da conversa do João.
    expect(
      sql(
        `select payload->>'conversation_id' from crm_lead_activities where lead_id = '${DO_JOAO}' and type = 'handoff_triggered' and reason is not null;`,
      ),
    ).toBe(id(32));
  });

  it.each([
    ["o negócio da própria Maria", DA_MARIA],
    ["o negócio sem titular ligado a ela", SEM_TITULAR],
  ])("%s continua sendo apagado", (_nome, lead) => {
    expect(legivel(lead)).toMatch(/^Cliente Anonimizado #[^|]+$/);
    expect(contagens.leads).toBe(2);
  });

  it("reaplicar o reparo da 0807, que roda a cada atualização, também poupa", () => {
    const baseline = readFileSync(join(process.cwd(), "supabase/baseline.sql"), "utf8");
    const inicio = baseline.indexOf(
      "update public.lead_field_proposals p\n   set motivo_recusa = null",
    );
    expect(inicio).toBeGreaterThan(0);
    // O motivo volta também no negócio sem titular: prova que o reparo rodou.
    sql(`update lead_field_proposals set motivo_recusa = 'Motivo' where lead_id = '${SEM_TITULAR}';
         ${baseline.slice(inicio, baseline.indexOf(";", inicio) + 1)}`);
    const motivo = (lead: string) =>
      sql(
        `select coalesce(motivo_recusa, '') from lead_field_proposals where lead_id = '${lead}';`,
      );
    expect(motivo(DO_JOAO)).toBe("Motivo");
    expect(motivo(SEM_TITULAR)).toBe("");
  });
});
