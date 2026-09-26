/**
 * EMPRESAS-CLIENTES (SempreCRM, migration 9001) — as regras que só o banco
 * garante, contra Postgres real com o `baseline.sql` aplicado:
 *
 *  1. um contato tem no máximo UMA empresa principal (índice parcial único);
 *  2. contato, empresa e negócio só se ligam dentro da MESMA organização
 *     (gatilho `trg_empresa_cliente_da_propria_org`, erro genérico PT404 —
 *     a FK sozinha aceitaria o id de outra organização);
 *  3. CNPJ só com 14 dígitos e único por organização (outra organização pode
 *     cadastrar o mesmo CNPJ: cada uma tem o seu cliente);
 *  4. apagar a empresa não apaga o negócio (`on delete set null`) e apagar o
 *     contato leva a ligação (`on delete cascade`).
 *
 * O isolamento de leitura por organização mora em `rls-isolation.test.ts`
 * (as duas tabelas estão na lista fixa dele).
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const PORTA = process.env.TEST_DB_PORT ?? "54329";
const pool = new pg.Pool({
  connectionString: `postgres://postgres:postgres@127.0.0.1:${PORTA}/postgres`,
  max: 4,
});

const ORG = "90010000-0000-4000-8000-000000000001";
const ORG_OUTRA = "90010000-0000-4000-8000-000000000002";

function erroDe(e: unknown): { code?: string; message: string } {
  const err = e as { code?: string; message?: string };
  return { code: err.code, message: err.message ?? String(e) };
}

async function tentar(sql: string, params: unknown[]): Promise<{ code?: string; message: string } | null> {
  try {
    await pool.query(sql, params);
    return null;
  } catch (e) {
    return erroDe(e);
  }
}

async function contato(org: string, nome: string): Promise<string> {
  const r = await pool.query(
    `insert into public.contacts (organization_id, display_name) values ($1, $2) returning id`,
    [org, nome],
  );
  return r.rows[0].id as string;
}

async function empresa(org: string, nome: string, cnpj: string | null = null): Promise<string> {
  const r = await pool.query(
    `insert into public.companies (organization_id, name, cnpj) values ($1, $2, $3) returning id`,
    [org, nome, cnpj],
  );
  return r.rows[0].id as string;
}

beforeAll(async () => {
  await pool.query(`delete from public.organizations where id in ($1, $2)`, [ORG, ORG_OUTRA]);
  await pool.query(
    `insert into public.organizations (id, slug, legal_name, display_name)
     values ($1, 'empresas-9001', 'Empresas 9001', 'Empresas 9001'),
            ($2, 'empresas-9001-b', 'Empresas 9001 B', 'Empresas 9001 B')`,
    [ORG, ORG_OUTRA],
  );
});

afterAll(async () => {
  await pool.end();
});

describe("empresas-clientes (9001)", () => {
  it("um contato pode estar em várias empresas, com uma principal só", async () => {
    const c = await contato(ORG, "Contador");
    const a = await empresa(ORG, "Cliente A");
    const b = await empresa(ORG, "Cliente B");

    await pool.query(
      `insert into public.contact_companies (organization_id, contact_id, company_id, is_primary) values ($1, $2, $3, true)`,
      [ORG, c, a],
    );
    expect(
      await tentar(
        `insert into public.contact_companies (organization_id, contact_id, company_id, is_primary) values ($1, $2, $3, false)`,
        [ORG, c, b],
      ),
    ).toBeNull();

    const segundaPrincipal = await tentar(
      `update public.contact_companies set is_primary = true where contact_id = $1 and company_id = $2`,
      [c, b],
    );
    expect(segundaPrincipal?.code).toBe("23505");

    const repetida = await tentar(
      `insert into public.contact_companies (organization_id, contact_id, company_id) values ($1, $2, $3)`,
      [ORG, c, a],
    );
    expect(repetida?.code).toBe("23505");
  });

  it("não liga contato ou empresa de outra organização (PT404 genérico)", async () => {
    const meu = await contato(ORG, "Meu contato");
    const alheio = await contato(ORG_OUTRA, "Contato alheio");
    const minha = await empresa(ORG, "Minha empresa");
    const alheia = await empresa(ORG_OUTRA, "Empresa alheia");

    const empresaDeFora = await tentar(
      `insert into public.contact_companies (organization_id, contact_id, company_id) values ($1, $2, $3)`,
      [ORG, meu, alheia],
    );
    expect(empresaDeFora?.code).toBe("PT404");

    const contatoDeFora = await tentar(
      `insert into public.contact_companies (organization_id, contact_id, company_id) values ($1, $2, $3)`,
      [ORG, alheio, minha],
    );
    expect(contatoDeFora?.code).toBe("PT404");
  });

  it("o negócio só aponta para empresa da própria organização", async () => {
    const pipe = await pool.query(
      `insert into public.crm_pipelines (organization_id, name, slug) values ($1, 'Funil 9001', 'funil-9001') returning id`,
      [ORG],
    );
    const stage = await pool.query(
      `insert into public.crm_stages (organization_id, pipeline_id, name, slug, position) values ($1, $2, 'Novo', 'novo', 1) returning id`,
      [ORG, pipe.rows[0].id],
    );
    const minha = await empresa(ORG, "Empresa do negócio");
    const alheia = await empresa(ORG_OUTRA, "Empresa de fora do negócio");

    const lead = await pool.query(
      `insert into public.crm_leads (organization_id, pipeline_id, stage_id, title, company_id)
       values ($1, $2, $3, 'Negócio 9001', $4) returning id`,
      [ORG, pipe.rows[0].id, stage.rows[0].id, minha],
    );

    const trocaParaFora = await tentar(`update public.crm_leads set company_id = $1 where id = $2`, [
      alheia,
      lead.rows[0].id,
    ]);
    expect(trocaParaFora?.code).toBe("PT404");

    // apagar a empresa não leva o negócio: o vínculo vira null
    await pool.query(`delete from public.companies where id = $1`, [minha]);
    const depois = await pool.query(`select company_id from public.crm_leads where id = $1`, [lead.rows[0].id]);
    expect(depois.rows).toHaveLength(1);
    expect(depois.rows[0].company_id).toBeNull();
  });

  it("CNPJ: só 14 dígitos, único por organização e livre entre organizações", async () => {
    const formatado = await tentar(`insert into public.companies (organization_id, name, cnpj) values ($1, 'X', $2)`, [
      ORG,
      "12.345.678/0001-95",
    ]);
    expect(formatado?.code).toBe("23514");

    await empresa(ORG, "Com CNPJ", "12345678000195");
    const repetido = await tentar(`insert into public.companies (organization_id, name, cnpj) values ($1, 'Y', $2)`, [
      ORG,
      "12345678000195",
    ]);
    expect(repetido?.code).toBe("23505");

    expect(await empresa(ORG_OUTRA, "O mesmo cliente na outra org", "12345678000195")).toBeTruthy();
  });

  it("apagar o contato leva a ligação junto", async () => {
    const c = await contato(ORG, "Vai sair");
    const e = await empresa(ORG, "Fica");
    await pool.query(
      `insert into public.contact_companies (organization_id, contact_id, company_id) values ($1, $2, $3)`,
      [ORG, c, e],
    );
    await pool.query(`delete from public.contacts where id = $1`, [c]);
    const r = await pool.query(`select count(*)::int as n from public.contact_companies where contact_id = $1`, [c]);
    expect(r.rows[0].n).toBe(0);
    const emp = await pool.query(`select count(*)::int as n from public.companies where id = $1`, [e]);
    expect(emp.rows[0].n).toBe(1);
  });
});
