/** Juntar fichas leva a empresa de quem sai; anonimizar solta a empresa (9992). */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const id = (n: number) => `9992aaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(1);
const A = id(2);
const B = id(3);
const PESSOA = id(4);
const OUTRA_PESSOA = id(5);

let seq = 100;
/** Cada ficha nasce um minuto depois da anterior: a ordem da herança é a de criação. */
function ficha(empresa: string | null, pessoa: string | null = null): string {
  const novo = id(++seq);
  const v = (x: string | null) => (x ? `'${x}'` : "null");
  sql(`insert into contacts (id, organization_id, name, company_id, person_id, created_at)
       values ('${novo}', '${ORG}', 'Ficha ${seq}', ${v(empresa)}, ${v(pessoa)},
               '2026-01-01'::timestamptz + interval '${seq} minutes');`);
  return novo;
}
const juntar = (fica: string, ...saem: string[]) =>
  sql(`select fn_mesclar_contatos('${ORG}', '${fica}', array['${saem.join("','")}']::uuid[]);`);
const vinculos = (c: string) =>
  sql(`select coalesce(company_id::text, '-') || ' ' || coalesce(person_id::text, '-')
         from contacts where id = '${c}';`);

beforeAll(() => {
  sql(`
    insert into organizations (id, slug, legal_name, display_name) values ('${ORG}', 'org-9992', 'Org', 'Org');
    insert into companies (id, organization_id, trade_name) values ('${A}', '${ORG}', 'A'), ('${B}', '${ORG}', 'B');
    insert into people (id, organization_id, full_name)
      values ('${PESSOA}', '${ORG}', 'Ana'), ('${OUTRA_PESSOA}', '${ORG}', 'Bia');`);
});

describe("juntar fichas", () => {
  it("a ficha sem empresa herda a empresa e a pessoa de quem sai", () => {
    const fica = ficha(null);
    juntar(fica, ficha(A, PESSOA));
    expect(vinculos(fica)).toBe(`${A} ${PESSOA}`);
  });

  it("a ficha que já tem empresa e pessoa fica com as dela", () => {
    const fica = ficha(B, OUTRA_PESSOA);
    juntar(fica, ficha(A, PESSOA));
    expect(vinculos(fica)).toBe(`${B} ${OUTRA_PESSOA}`);
  });

  it("com várias saindo, vale a mais antiga que tem cada vínculo", () => {
    const fica = ficha(null);
    const antiga = ficha(null, PESSOA);
    const doMeio = ficha(B);
    const nova = ficha(A, OUTRA_PESSOA);
    juntar(fica, nova, doMeio, antiga);
    expect(vinculos(fica)).toBe(`${B} ${PESSOA}`);
  });

  it("a empresa desvinculada de propósito não volta numa junção seguinte", () => {
    const fica = ficha(null);
    juntar(fica, ficha(A));
    sql(`update contacts set company_id = null where id = '${fica}';`);
    juntar(fica, ficha(null, PESSOA));
    expect(vinculos(fica)).toBe(`- ${PESSOA}`);
  });
});

describe("anonimizar", () => {
  it("solta a empresa da ficha e das que foram juntadas nela", () => {
    const fica = ficha(null);
    const saiu = ficha(A);
    const controle = ficha(A);
    juntar(fica, saiu);
    sql(`select fn_lgpd_cascade_redact_contact('${ORG}', '${fica}', null);`);
    expect(vinculos(fica)).toBe("- -");
    expect(vinculos(saiu)).toBe("- -");
    expect(vinculos(controle)).toBe(`${A} -`);
    // Nem uma gravação posterior religa.
    sql(`update contacts set company_id = '${A}' where id = '${fica}';`);
    expect(vinculos(fica)).toBe("- -");
  });

  it("a atualização corrige quem já estava anonimizado e poupa os demais", () => {
    const antigo = ficha(A);
    const vivo = ficha(A);
    const baseline = readFileSync(join(process.cwd(), "supabase/baseline.sql"), "utf8");
    const inicio = baseline.indexOf("update public.contacts set company_id = null");
    expect(inicio).toBeGreaterThan(0);
    // O estado de antes: anonimizado com o gatilho desligado.
    sql(`begin; set local session_replication_role = replica;
         update contacts set is_anonymized = true, anonymized_at = now() where id = '${antigo}'; commit;`);
    expect(vinculos(antigo)).toBe(`${A} -`);
    sql(baseline.slice(inicio, baseline.indexOf(";", inicio) + 1));
    expect(vinculos(antigo)).toBe("- -");
    expect(vinculos(vivo)).toBe(`${A} -`);
  });
});
