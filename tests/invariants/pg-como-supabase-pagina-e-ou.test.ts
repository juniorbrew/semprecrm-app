import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { pgComoSupabase } from "../pg-como-supabase";

/**
 * O ADAPTADOR PAGINA, DESEMPATA E UNE CONDIÇÕES — medido antes de medir.
 *
 * Nasceu pela varredura de LGPD: ela lê em páginas (`.order().range()`), pergunta
 * ao banco pelo que falta redigir (`.or()` com caminho JSON, `not.is.null` e valor
 * entre aspas) e escreve pelo mesmo filtro. Um `range` que devolvesse tudo, ou um
 * `or` que não filtrasse, faria a varredura parecer completa sem ser.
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
const db = pgComoSupabase(pool);

const ORG = "ada57e00-0000-4000-8000-000000000648";

const nomes = (data: unknown) => (data as Array<{ name: string }>).map((x) => x.name);
const extras = (colunas = "name") =>
  db.from("crm_pipelines").select(colunas, { count: "exact" }).eq("organization_id", ORG).eq("is_default", false);

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-adaptador-pagina', 'Adaptador Pagina', 'Adaptador Pagina') on conflict (id) do nothing`,
    [ORG],
  );
  // O trigger de seed criou o "Pedidos" (default). Bravo e Charlie empatam na posição.
  await pool.query(
    `insert into crm_pipelines (organization_id, name, slug, is_default, position, description, settings) values
       ($1, 'Alfa (pronto)', 'alfa',    false, 10, null,        '{"marca": true}'),
       ($1, 'Charlie',       'charlie', false, 20, 'tem texto', '{"marca": true}'),
       ($1, 'Bravo',         'bravo',   false, 20, null,        '{"outra": 1}'),
       ($1, 'Delta',         'delta',   false, 30, null,        '{}')
     on conflict do nothing`,
    [ORG],
  );
});

afterAll(async () => {
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.end();
});

describe("o adaptador PAGINA", () => {
  it("`range` devolve a fatia com o fim incluído, e a contagem é a do todo", async () => {
    const primeira = await extras().order("position").order("name").range(0, 1);
    expect(nomes(primeira.data)).toEqual(["Alfa (pronto)", "Bravo"]);
    expect(primeira.count).toBe(4);

    const segunda = await extras().order("position").order("name").range(2, 3);
    expect(nomes(segunda.data)).toEqual(["Charlie", "Delta"]);

    const depoisDoFim = await extras().order("position").order("name").range(4, 5);
    expect(depoisDoFim.data).toEqual([]);
  });
});

describe("o adaptador UNE condições — `.or()`", () => {
  it("`not.is.null`, caminho JSON e valor entre aspas filtram na LEITURA", async () => {
    // Alfa e Charlie têm a marca; Charlie volta pela descrição, Alfa fica de fora.
    const semMarca = await extras().or("settings->>marca.is.null,description.not.is.null").order("name");
    expect(nomes(semMarca.data)).toEqual(["Bravo", "Charlie", "Delta"]);

    const entreAspas = await extras().or('name.neq."Alfa (pronto)",settings.neq."{}"').order("name");
    expect(nomes(entreAspas.data)).toEqual(["Alfa (pronto)", "Bravo", "Charlie", "Delta"]);

    const semAlfa = await extras().or('name.neq."Alfa (pronto)"').order("name");
    expect(nomes(semAlfa.data)).toEqual(["Bravo", "Charlie", "Delta"]);

    const jsonVazio = await extras().or('settings.neq."{}"').order("name");
    expect(nomes(jsonVazio.data)).toEqual(["Alfa (pronto)", "Bravo", "Charlie"]);
  });

  it("na ESCRITA só alcança quem casa, e a contagem é a das linhas mudadas", async () => {
    const { count, error } = await db
      .from("crm_pipelines")
      .update({ description: null }, { count: "exact" })
      .eq("organization_id", ORG)
      .eq("is_default", false)
      .or("description.not.is.null");
    expect(error).toBeNull();
    expect(count).toBe(1);
  });

  it("operador que ele não conhece ESTOURA, em vez de ignorar a condição", () => {
    expect(() => extras().or("name.ilike.*a*")).toThrow(/não está implementado/);
  });
});

describe("o limite da URL vale também para a ESCRITA", () => {
  it("`.in()` acima de `maxItensNoIn` vira `{error}` 414 e não grava nada", async () => {
    const limitado = pgComoSupabase(pool, { maxItensNoIn: 2 });
    const { error } = await limitado
      .from("crm_pipelines")
      .update({ description: "não pode gravar" })
      .eq("organization_id", ORG)
      .in("name", ["Bravo", "Charlie", "Delta"]);
    expect(error?.code).toBe("414");

    const { data } = await extras().eq("description", "não pode gravar");
    expect(data).toEqual([]);
  });
});
