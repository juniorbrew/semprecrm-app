import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import {
  completarRedacaoDoContato,
  varrerRedacoesIncompletas,
  type ClienteDaCascata,
} from "@/lib/lgpd/cascata";

import { pgComoSupabase } from "../pg-como-supabase";

/**
 * A VARREDURA DE LGPD ALCANÇA TODO O HISTÓRICO — no Postgres real, com os limites do PostgREST.
 *
 * O PostgREST corta toda resposta em 1000 linhas sem erro nenhum, e o gateway recusa
 * (414) uma lista de mais de 207 ids na URL. A varredura baixava o histórico de 100
 * contatos por vez para decidir em memória e escrevia por lista de ids: passando
 * desses números, o texto escrito depois da anonimização ficava legível para sempre,
 * sem falha registrada. Os dublês de unidade não têm nenhum dos dois limites.
 */
if (!process.env.TEST_DB_CONTAINER) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const pool = new pg.Pool({
  host: "127.0.0.1",
  port: Number(process.env.TEST_DB_PORT ?? 54329),
  user: "postgres",
  password: "postgres",
  database: "postgres",
  max: 2,
});
const db = pgComoSupabase(pool, { maxLinhas: 1000, maxItensNoIn: 207 }) as unknown as ClienteDaCascata;

const ORG = "a11ca4c0-0000-4000-8000-000000000001";
const id = (n: number) => `a11ca4c0-1111-4000-8000-${String(n).padStart(12, "0")}`;
/** Pediu para ser esquecido. */
const TITULAR = id(1);
/** Cliente viva, dona do negócio em que o titular é só contato relacionado. */
const ANA = id(2);
const NEGOCIO_DO_TITULAR = "a11ca4c0-2222-4000-8000-000000000001";
const NEGOCIO_DA_ANA = "a11ca4c0-2222-4000-8000-000000000002";

const TEXTO = "Perdido — Outro motivo: a Maria Souza mudou de cidade";

async function contar(sql: string, valores: unknown[] = []): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(`select count(*)::int as n from ${sql}`, valores);
  return rows[0]!.n;
}

/** Atividades que ainda guardam o texto, em qualquer dos três campos livres. */
const comTexto = (onde: string, valores: unknown[] = []) =>
  contar(
    `crm_lead_activities where (payload::text || metadata::text || coalesce(reason, '')) like '%Maria%' and (${onde})`,
    valores,
  );

async function atividades(quantas: number, campos: { lead: string | null; contato: string | null }) {
  await pool.query(
    `insert into crm_lead_activities (organization_id, lead_id, contact_id, type, source_module, payload, metadata, reason)
     select $1, $2, $3, 'note', 'crm', '{"texto": "Maria Souza"}', '{"cliente": "Maria Souza"}', $4
       from generate_series(1, $5)`,
    [ORG, campos.lead, campos.contato, TEXTO, quantas],
  );
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, 'lgpd-varredura', 'V', 'V')`,
    [ORG],
  );
  await pool.query(
    `insert into contacts (id, organization_id, name) values ($2, $1, 'Maria Souza'), ($3, $1, 'Ana')`,
    [ORG, TITULAR, ANA],
  );
  // O funil "Pedidos" nasce com a organização.
  await pool.query(
    `insert into crm_leads (id, organization_id, contact_id, title, pipeline_id, stage_id)
     select v.id::uuid, $1, v.contato::uuid, v.titulo, s.pipeline_id, s.id
       from (values ($2, $3, 'Casa da Maria Souza'), ($4, $5, 'Casa da Ana')) as v(id, contato, titulo),
            lateral (select id, pipeline_id from crm_stages where organization_id = $1 order by position limit 1) s`,
    [ORG, NEGOCIO_DO_TITULAR, TITULAR, NEGOCIO_DA_ANA, ANA],
  );
  await pool.query(
    `insert into crm_lead_links (organization_id, lead_id, link_kind, target_kind, target_id)
     values ($1, $2, 'related', 'contact', $3)`,
    [ORG, NEGOCIO_DA_ANA, TITULAR],
  );
  await atividades(1200, { lead: NEGOCIO_DO_TITULAR, contato: TITULAR });
  await pool.query("select fn_lgpd_cascade_redact_contact($1, $2, null)", [ORG, TITULAR]);
});

afterAll(async () => {
  await pool.end();
});

describe("a varredura no Postgres real, com 1000 linhas por resposta e 207 ids por lista", () => {
  it("quem o BANCO acabou de anonimizar não tem nada pendente, e não ocupa a vaga de ninguém", async () => {
    // `fn_lgpd_cascade_redact_contact` deixa `{}` e o rótulo com `#`, não a marca daqui.
    expect(await varrerRedacoesIncompletas(db)).toMatchObject({ examinados: 1, comResiduo: 0, falhas: [] });
  });

  it("⭐ histórico de 1200 atividades: o texto escrito DEPOIS da anonimização some", async () => {
    await atividades(300, { lead: NEGOCIO_DO_TITULAR, contato: TITULAR });
    expect(await comTexto("contact_id = $1", [TITULAR])).toBe(300);

    const r = await varrerRedacoesIncompletas(db);

    expect(r.falhas).toEqual([]);
    expect(await comTexto("contact_id = $1", [TITULAR])).toBe(0);
    expect(r.completados.map((c) => c.contactId)).toEqual([TITULAR]);
    expect(r.temResto).toBe(false);
  });

  it("⭐ um texto novo no meio de 1500 atividades já limpas é achado", async () => {
    await atividades(1, { lead: NEGOCIO_DO_TITULAR, contato: TITULAR });

    const r = await varrerRedacoesIncompletas(db);

    expect(r.completados[0]?.resultado.atividadesRedigidas).toBe(1);
    expect(await comTexto("contact_id = $1", [TITULAR])).toBe(0);
  });

  it("⭐ texto deixado numa linha que já tinha a marca de redigida também sai", async () => {
    // O estado que a varredura deixava até o PR 20: marcava o payload e esquecia o motivo.
    await pool.query(
      `update crm_lead_activities set reason = $2
        where id = (select id from crm_lead_activities where contact_id = $1 limit 1)`,
      [TITULAR, TEXTO],
    );

    await varrerRedacoesIncompletas(db);

    expect(await comTexto("contact_id = $1", [TITULAR])).toBe(0);
  });

  it("⭐ atividade SEM contato no negócio do titular é redigida (passagem ao humano, checklist)", async () => {
    await atividades(2, { lead: NEGOCIO_DO_TITULAR, contato: null });
    // A marca que impede o plano de tarefas de rodar duas vezes: ids e configuração.
    await pool.query(
      `insert into crm_lead_activities (organization_id, lead_id, type, source_module, payload)
       values ($1, $2, 'task_plan_applied', 'tarefas', '{"plano_id": "p1"}')`,
      [ORG, NEGOCIO_DO_TITULAR],
    );

    const r = await varrerRedacoesIncompletas(db);

    expect(r.completados.map((c) => c.contactId)).toEqual([TITULAR]);
    expect(await comTexto("lead_id = $1", [NEGOCIO_DO_TITULAR])).toBe(0);
    expect(await contar(`crm_lead_activities where payload = '{"plano_id": "p1"}'`)).toBe(1);
  });

  it("⭐ o que é de OUTRA pessoa, viva, não é apagado: nem no negócio dela, nem no do titular", async () => {
    // O titular é só contato relacionado do negócio da Ana. Redigir ali toda madrugada
    // apagaria o histórico de quem não pediu nada.
    await atividades(1, { lead: NEGOCIO_DA_ANA, contato: ANA });
    await atividades(1, { lead: NEGOCIO_DA_ANA, contato: null });
    await atividades(1, { lead: NEGOCIO_DO_TITULAR, contato: ANA });
    await pool.query("update crm_leads set title = 'Casa da Ana' where id = $1", [NEGOCIO_DA_ANA]);

    const r = await varrerRedacoesIncompletas(db);

    expect(r.completados).toEqual([]);
    expect(await comTexto("lead_id = $1 or contact_id = $2", [NEGOCIO_DA_ANA, ANA])).toBe(3);
    expect(await contar("crm_leads where id = $1 and title = 'Casa da Ana'", [NEGOCIO_DA_ANA])).toBe(1);
  });

  it("⭐ cada fonte com UM resto só leva a varredura até o contato, e a segunda passada não acha nada", async () => {
    const fontes: Array<[tabela: string, contato: string, semear: () => Promise<unknown>]> = [
      ["crm_leads", id(11), () =>
        pool.query(
          `insert into crm_leads (organization_id, contact_id, title, pipeline_id, stage_id)
           select $1, $2, 'Maria Souza', pipeline_id, stage_id from crm_leads where id = $3`,
          [ORG, id(11), NEGOCIO_DA_ANA],
        )],
      ["lead_notes", id(12), () =>
        pool.query(
          `insert into lead_notes (organization_id, contact_id, headline, body) values ($1, $2, '(anonimizado)', 'Maria Souza')`,
          [ORG, id(12)],
        )],
      ["lead_state", id(13), () =>
        pool.query(
          `insert into lead_state (organization_id, contact_id, qualification) values ($1, $2, '{"nome": "Maria Souza"}')`,
          [ORG, id(13)],
        )],
      ["crm_lead_links", id(18), () =>
        pool.query(
          `insert into crm_lead_links (organization_id, lead_id, link_kind, target_kind, target_id, metadata)
           values ($1, $2, 'related', 'contact', $3, '{"papel": "filha da Maria"}')`,
          [ORG, NEGOCIO_DA_ANA, id(18)],
        )],
      ["lead_notes", id(19), () =>
        pool.query(`insert into lead_notes (organization_id, contact_id, headline, body) values ($1, $2, 'Maria Souza', '(anonimizado)')`, [ORG, id(19)])],
      ["lead_state", id(20), () =>
        pool.query(`insert into lead_state (organization_id, contact_id, next_action) values ($1, $2, 'Ligar para a Maria Souza')`, [ORG, id(20)])],
      ["crm_lead_activities", id(21), () =>
        pool.query(`insert into crm_lead_activities (organization_id, contact_id, lead_id, type, source_module, payload, metadata) values ($1, $2, $3, 'note', 'crm', '{"texto": "Maria Souza"}', '{}')`, [ORG, id(21), NEGOCIO_DA_ANA])],
      ["crm_lead_activities", id(22), () =>
        pool.query(`insert into crm_lead_activities (organization_id, contact_id, lead_id, type, source_module, payload, metadata) values ($1, $2, $3, 'note', 'crm', '{"redacted": true}', '{"cliente": "Maria Souza"}')`, [ORG, id(22), NEGOCIO_DA_ANA])],
      ["crm_lead_activities", id(23), () =>
        pool.query(`insert into crm_lead_activities (organization_id, contact_id, lead_id, type, source_module, payload, metadata) values ($1, $2, $3, 'note', 'crm', '{}', '{"cliente": "Maria Souza"}')`, [ORG, id(23), NEGOCIO_DA_ANA])],
      ["contacts:social_identity", id(14), () =>
        pool.query("update contacts set social_identity = 'maria.souza' where id = $1", [id(14)])],
      ["ai_agent_runs", id(15), async () => {
        await pool.query(
          `insert into channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
           values ($2, $1, 'lgpd-varredura', '\\x00')`,
          [ORG, id(91)],
        );
        await pool.query(
          "insert into ai_agents (id, organization_id, name, model, system_prompt) values ($2, $1, 'A', 'm', 'p')",
          [ORG, id(92)],
        );
        await pool.query(
          `insert into ai_agent_versions (id, organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status)
           values ($2, $1, $3, 1, 'p', 'anthropic', 'm', $4, 'published')`,
          [ORG, id(93), id(92), id(91)],
        );
        await pool.query(
          `insert into ai_agent_runs (organization_id, agent_id, agent_version_id, contact_id, status, tool_calls)
           values ($1, $2, $3, $4, 'completed', '[{"step": 0, "text": "Oi, Maria Souza", "tool_calls": []}]'),
                  ($1, $2, $3, $4, 'completed', '[]')`,
          [ORG, id(92), id(93), id(15)],
        );
      }],
      ["messages:media_derived_text", id(16), async () => {
        const { rows } = await pool.query<{ id: string }>(
          "insert into conversations (organization_id, contact_id, channel_session_id) values ($1, $2, $3) returning id",
          [ORG, id(16), id(91)],
        );
        await pool.query(
          `insert into messages (organization_id, conversation_id, channel_session_id, contact_id, type, direction, body, media_derived_text)
           values ($1, $2, $3, $4, 'audio', 'inbound', '[mensagem anonimizada]', 'aqui é a Maria Souza')`,
          [ORG, rows[0]!.id, id(91), id(16)],
        );
      }],
      ["followup_enrollments", id(17), async () => {
        const { rows: versao } = await pool.query<{ id: string }>(
          `insert into followup_flow_versions (organization_id, graph) values ($1, '{"nodes": [], "edges": []}') returning id`,
          [ORG],
        );
        const { rows: fluxo } = await pool.query<{ id: string }>(
          "insert into followup_flow_pointers (organization_id, name, status, active_version_id) values ($1, 'F', 'active', $2) returning id",
          [ORG, versao[0]!.id],
        );
        await pool.query(
          `insert into followup_enrollments (organization_id, contact_id, pointer_id, version_id, current_node_id, status, next_eval_at)
           values ($1, $2, $3, $4, 'n', 'active', now())`,
          [ORG, id(17), fluxo[0]!.id, versao[0]!.id],
        );
      }],
    ];
    await pool.query(
      `insert into contacts (id, organization_id, name, is_anonymized, anonymized_at)
       select c::uuid, $1, 'Cliente Anonimizado', true, now() from unnest($2::text[]) c`,
      [ORG, fontes.map(([, contato]) => contato)],
    );
    for (const [, , semear] of fontes) await semear();

    const r = await varrerRedacoesIncompletas(db);

    expect(r.falhas).toEqual([]);
    expect(Object.fromEntries(r.completados.map((c) => [c.contactId, c.resultado.tabelas]))).toEqual(
      Object.fromEntries(fontes.map(([tabela, contato]) => [contato, [tabela]])),
    );
    expect((await varrerRedacoesIncompletas(db)).comResiduo).toBe(0);
  });

  it("⭐ com mais de 1000 contatos anonimizados, o último também é examinado", async () => {
    await pool.query(
      `insert into contacts (id, organization_id, name, is_anonymized, anonymized_at)
       select ('a11ca4c0-3333-4000-8000-' || lpad(n::text, 12, '0'))::uuid, $1, 'Cliente Anonimizado', true, now()
         from generate_series(1, 1100) n`,
      [ORG],
    );
    const ultimo = "a11ca4c0-3333-4000-8000-000000001100";
    await pool.query("update contacts set social_identity = 'maria.souza' where id = $1", [ultimo]);

    const r = await varrerRedacoesIncompletas(db);

    expect(r.examinados).toBeGreaterThan(1100);
    expect(r.completados.map((c) => c.contactId)).toEqual([ultimo]);
  });

  it("⭐ titular com mais de 207 negócios: a atividade sem contato de cada um também sai", async () => {
    await pool.query(
      `insert into crm_leads (organization_id, contact_id, title, pipeline_id, stage_id)
       select $1, $2, 'x (anonimizado)', pipeline_id, stage_id from crm_leads, generate_series(1, 250) where id = $3`,
      [ORG, TITULAR, NEGOCIO_DO_TITULAR],
    );
    await pool.query(
      `insert into crm_lead_activities (organization_id, lead_id, type, source_module, reason)
       select $1, id, 'note', 'crm', $3 from crm_leads where contact_id = $2 and title = 'x (anonimizado)'`,
      [ORG, TITULAR, TEXTO],
    );

    const r = await varrerRedacoesIncompletas(db);

    expect(r.falhas).toEqual([]);
    expect(r.completados[0]?.resultado.atividadesRedigidas).toBe(250);
  });

  it("⭐ o botão da ficha, que usa a mesma função, também passa dos 207", async () => {
    await atividades(300, { lead: NEGOCIO_DO_TITULAR, contato: TITULAR });

    const r = await completarRedacaoDoContato(db, { id: TITULAR, organizationId: ORG });

    expect(r.falhas).toEqual([]);
    expect(r.atividadesRedigidas).toBe(300);
    expect(await comTexto("contact_id = $1", [TITULAR])).toBe(0);
  });
});
