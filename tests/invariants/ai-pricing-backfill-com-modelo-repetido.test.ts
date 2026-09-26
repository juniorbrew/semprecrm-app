/**
 * BACKFILL DE `ai_pricing` COM O MESMO MODELO EM DOIS PROVEDORES (SempreCRM).
 *
 * `ai_models` é único por `(provider, model_id)`, então o catálogo sincronizado
 * pode ter `google/gemini-2.5-flash` pela OpenRouter E pelo Google. `ai_pricing`
 * tem PK só em `model`. O backfill do baseline ("backfill 0068 a partir de
 * ai_models") inseria as duas linhas no mesmo comando e morria em
 * `ai_pricing_pkey`, e a atualização de uma instalação viva parava ali.
 *
 * O teste roda o TRECHO DO PRÓPRIO baseline (não uma cópia), com dois
 * provedores para o mesmo modelo, e cobra: sem erro, uma linha só.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";

const PORTA = process.env.TEST_DB_PORT ?? "54329";
const pool = new pg.Pool({
  connectionString: `postgres://postgres:postgres@127.0.0.1:${PORTA}/postgres`,
  max: 2,
});

const MODELO = "inv-sempre/modelo-repetido";

function trechoDoBackfill(): string {
  const baseline = readFileSync(resolve(__dirname, "../../supabase/baseline.sql"), "utf8").replace(/\r\n/g, "\n");
  const marca = "'backfill 0068 a partir de ai_models'";
  const i = baseline.indexOf(marca);
  expect(i, "o backfill de ai_pricing sumiu do baseline").toBeGreaterThan(-1);
  const inicio = baseline.lastIndexOf("insert into public.ai_pricing", i);
  const fim = baseline.indexOf(";", i);
  return baseline.slice(inicio, fim + 1);
}

afterAll(async () => {
  await pool.end();
});

describe("backfill de ai_pricing com model_id repetido entre provedores", () => {
  it("re-aplicar não quebra na PK e grava uma linha por modelo", async () => {
    const trecho = trechoDoBackfill();
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query(
        `insert into public.ai_models (provider, model_id, display_name, input_price_per_million_cents, output_price_per_million_cents)
         values ('inv-prov-a', $1, 'x', 10, 20), ('inv-prov-b', $1, 'x', 10, 20)`,
        [MODELO],
      );
      await c.query(trecho);
      await c.query(trecho);
      const { rows } = await c.query("select count(*)::int as n from public.ai_pricing where model = $1", [MODELO]);
      expect(rows[0].n).toBe(1);
    } finally {
      await c.query("rollback");
      c.release();
    }
  });
});
