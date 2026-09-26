/**
 * FREQUÊNCIA DAS AUTOMAÇÕES (SempreCRM, migration 9002) — contra Postgres real
 * com o `baseline.sql` aplicado:
 *
 *  1. a regra existente continua `every_time` (o default não muda nada);
 *  2. `cooldown` exige as horas, e as horas ficam entre 0,05 e 720;
 *  3. `fn_automacao_reservar` dá a vez UMA vez por escopo e conta as vezes
 *     ignoradas na mesma linha;
 *  4. atendimento novo (outra `service_revision`) é outro escopo;
 *  5. `cooldown` libera de novo quando o intervalo passa;
 *  6. `fn_automacao_liberar` devolve a vez;
 *  7. quem é da organização lê as reservas; ninguém escreve por fora do motor,
 *     e as funções só o `service_role` executa.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const PORTA = process.env.TEST_DB_PORT ?? "54329";
const pool = new pg.Pool({
  connectionString: `postgres://postgres:postgres@127.0.0.1:${PORTA}/postgres`,
  max: 4,
});

const ORG = "90020000-0000-4000-8000-000000000001";

function erroDe(e: unknown): { code?: string; message: string } {
  const err = e as { code?: string; message?: string };
  return { code: err.code, message: err.message ?? String(e) };
}

async function tentar(sql: string, params: unknown[] = []): Promise<{ code?: string; message: string } | null> {
  try {
    await pool.query(sql, params);
    return null;
  } catch (e) {
    return erroDe(e);
  }
}

async function contato(nome: string): Promise<string> {
  const r = await pool.query(
    `insert into public.contacts (organization_id, display_name) values ($1, $2) returning id`,
    [ORG, nome],
  );
  return r.rows[0].id as string;
}

async function regra(extra: string = "", valores: unknown[] = []): Promise<string> {
  const r = await pool.query(
    `insert into public.automation_rules (organization_id, name, trigger_event, conditions, actions${extra ? `, ${extra}` : ""})
     values ($1, 'boas-vindas', 'message.received', '[]'::jsonb, '[]'::jsonb${valores.map((_, i) => `, $${i + 2}`).join("")})
     returning id`,
    [ORG, ...valores],
  );
  return r.rows[0].id as string;
}

async function reservar(
  rule: string,
  contact: string,
  escopo: string,
  horas: number | null = null,
  evento: string | null = null,
): Promise<boolean> {
  const r = await pool.query(`select public.fn_automacao_reservar($1, $2, $3, $4, $5, $6) as ok`, [
    ORG,
    rule,
    contact,
    escopo,
    horas,
    evento,
  ]);
  return r.rows[0].ok as boolean;
}

beforeAll(async () => {
  await pool.query(`delete from public.organizations where id = $1`, [ORG]);
  await pool.query(
    `insert into public.organizations (id, slug, legal_name, display_name)
     values ($1, 'frequencia-9002', 'Frequência 9002', 'Frequência 9002')`,
    [ORG],
  );
});

afterAll(async () => {
  await pool.end();
});

describe("frequência das automações (9002)", () => {
  it("regra sem escolha fica every_time; cooldown exige horas entre 0,05 e 720", async () => {
    const id = await regra();
    const r = await pool.query(`select run_frequency, cooldown_hours from public.automation_rules where id = $1`, [id]);
    expect(r.rows[0]).toEqual({ run_frequency: "every_time", cooldown_hours: null });

    expect((await tentar(`update public.automation_rules set run_frequency = 'cooldown' where id = $1`, [id]))?.code).toBe(
      "23514",
    );
    expect(
      (await tentar(`update public.automation_rules set run_frequency = 'cooldown', cooldown_hours = 900 where id = $1`, [id]))
        ?.code,
    ).toBe("23514");
    expect(
      await tentar(`update public.automation_rules set run_frequency = 'cooldown', cooldown_hours = 2 where id = $1`, [id]),
    ).toBeNull();
    expect((await tentar(`update public.automation_rules set run_frequency = 'sempre' where id = $1`, [id]))?.code).toBe(
      "23514",
    );
  });

  it("uma vez por escopo, e as vezes ignoradas ficam contadas", async () => {
    const r = await regra();
    const c = await contato("Cliente 1");
    expect(await reservar(r, c, "contato")).toBe(true);
    expect(await reservar(r, c, "contato")).toBe(false);
    expect(await reservar(r, c, "contato")).toBe(false);
    const g = await pool.query(
      `select skipped_count, last_skipped_at is not null as marcou from public.automation_rule_guards where rule_id = $1 and contact_id = $2`,
      [r, c],
    );
    expect(g.rows[0]).toEqual({ skipped_count: 2, marcou: true });

    // Outro contato tem a sua vez.
    const outro = await contato("Cliente 2");
    expect(await reservar(r, outro, "contato")).toBe(true);
  });

  it("atendimento novo (outra revisão da conversa) é outro escopo", async () => {
    const r = await regra();
    const c = await contato("Cliente 3");
    expect(await reservar(r, c, "atendimento:conv-1:1")).toBe(true);
    expect(await reservar(r, c, "atendimento:conv-1:1")).toBe(false);
    expect(await reservar(r, c, "atendimento:conv-1:2")).toBe(true);
  });

  it("cooldown libera de novo quando o intervalo passa", async () => {
    const r = await regra();
    const c = await contato("Cliente 4");
    expect(await reservar(r, c, "intervalo", 1)).toBe(true);
    expect(await reservar(r, c, "intervalo", 1)).toBe(false);
    await pool.query(
      `update public.automation_rule_guards set last_run_at = now() - interval '2 hours' where rule_id = $1 and contact_id = $2`,
      [r, c],
    );
    expect(await reservar(r, c, "intervalo", 1)).toBe(true);
    expect(await reservar(r, c, "intervalo", 1)).toBe(false);
  });

  it("liberar devolve a vez e mantém a contagem de vezes ignoradas", async () => {
    const r = await regra();
    const c = await contato("Cliente 5");
    expect(await reservar(r, c, "contato")).toBe(true);
    expect(await reservar(r, c, "contato")).toBe(false);
    await pool.query(`select public.fn_automacao_liberar($1, $2, $3)`, [r, c, "contato"]);
    expect(await reservar(r, c, "contato")).toBe(true);
    expect(await reservar(r, c, "contato")).toBe(false);
    const g = await pool.query(`select skipped_count from public.automation_rule_guards where rule_id = $1 and contact_id = $2`, [
      r,
      c,
    ]);
    expect(g.rows[0].skipped_count).toBe(2);
  });

  it("atendimento novo aposenta só as revisões ANTERIORES da mesma conversa", async () => {
    const r = await regra();
    const c = await contato("Cliente 7");
    await reservar(r, c, "atendimento:conv-7:1");
    await reservar(r, c, "atendimento:conv-7:2");
    await reservar(r, c, "atendimento:conv-8:1");
    const n = await pool.query(
      `select array_agg(scope_key order by scope_key) as escopos from public.automation_rule_guards where rule_id = $1 and contact_id = $2`,
      [r, c],
    );
    expect(n.rows[0].escopos).toEqual(["atendimento:conv-7:2", "atendimento:conv-8:1"]);
  });

  it("contato em duas conversas: uma não apaga a vez da outra", async () => {
    const r = await regra();
    const c = await contato("Cliente 8");
    expect(await reservar(r, c, "atendimento:conv-a:1")).toBe(true);
    expect(await reservar(r, c, "atendimento:conv-b:1")).toBe(true);
    expect(await reservar(r, c, "atendimento:conv-a:1")).toBe(false);
    expect(await reservar(r, c, "atendimento:conv-b:1")).toBe(false);
  });

  it("evento atrasado de um atendimento que já acabou é recusado e não apaga o atual", async () => {
    const r = await regra();
    const c = await contato("Cliente 9");
    expect(await reservar(r, c, "atendimento:conv-9:4")).toBe(true);
    expect(await reservar(r, c, "atendimento:conv-9:3")).toBe(false);
    expect(await reservar(r, c, "atendimento:conv-9:4")).toBe(false);
  });

  it("a nova tentativa do MESMO evento retoma a reserva só enquanto a regra não agiu", async () => {
    const r = await regra();
    const c = await contato("Cliente 10");
    const ev = "90020000-0000-4000-8000-0000000000e1";
    expect(await reservar(r, c, "contato", null, ev)).toBe(true);
    // O evento falhou antes de agir e voltou: a reserva é dele.
    expect(await reservar(r, c, "contato", null, ev)).toBe(true);
    // Outro evento não passa.
    expect(await reservar(r, c, "contato", null, "90020000-0000-4000-8000-0000000000e2")).toBe(false);
    // A regra agiu e confirmou: o mesmo evento voltando (tombo do worker) não repete.
    await pool.query(`select public.fn_automacao_confirmar($1, $2, $3)`, [r, c, "contato"]);
    expect(await reservar(r, c, "contato", null, ev)).toBe(false);
  });

  it("apagar a regra ou o contato leva as reservas", async () => {
    const r = await regra();
    const c = await contato("Cliente 6");
    await reservar(r, c, "contato");
    await pool.query(`delete from public.contacts where id = $1`, [c]);
    const n = await pool.query(`select count(*)::int as n from public.automation_rule_guards where rule_id = $1`, [r]);
    expect(n.rows[0].n).toBe(0);
  });

  it("as funções não são do authenticated nem do anon; a tabela não aceita escrita por fora", async () => {
    const privs = await pool.query(
      `select has_function_privilege('authenticated', 'public.fn_automacao_reservar(uuid,uuid,uuid,text,numeric,uuid)', 'execute') as auth_reservar,
              has_function_privilege('anon', 'public.fn_automacao_reservar(uuid,uuid,uuid,text,numeric,uuid)', 'execute') as anon_reservar,
              has_function_privilege('authenticated', 'public.fn_automacao_liberar(uuid,uuid,text)', 'execute') as auth_liberar,
              has_table_privilege('authenticated', 'public.automation_rule_guards', 'insert') as auth_insert,
              has_table_privilege('authenticated', 'public.automation_rule_guards', 'select') as auth_select,
              has_function_privilege('service_role', 'public.fn_automacao_reservar(uuid,uuid,uuid,text,numeric,uuid)', 'execute') as service_reservar`,
    );
    expect(privs.rows[0]).toEqual({
      auth_reservar: false,
      anon_reservar: false,
      auth_liberar: false,
      auth_insert: false,
      auth_select: true,
      service_reservar: true,
    });
  });
});
