/**
 * O resolvedor do `sync-upstream.yml` (SempreCRM): conflito no apêndice do
 * baseline em que os DOIS lados só acrescentaram (base comum vazia) fica com os
 * dois blocos, o do original primeiro. Qualquer outra coisa é recusada e vira
 * issue: os dois lados mudando um trecho que já existia, ou conflito em arquivo
 * fora da lista.
 *
 * O script testado é o que está DENTRO do workflow (extraído do YAML), não uma
 * cópia — mudar um sem o outro não passa.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = path.resolve(__dirname, "../..");

function resolvedor(): string {
  const yml = fs.readFileSync(path.join(RAIZ, ".github/workflows/sync-upstream.yml"), "utf8").replace(/\r\n/g, "\n");
  const m = yml.match(/python3 - <<'PY'\n([\s\S]*?)\n\s*PY\n/);
  expect(m, "o bloco python do resolvedor sumiu do workflow").toBeTruthy();
  return m![1]!
    .split("\n")
    .map((l) => l.replace(/^ {10}/, ""))
    .join("\n")
    .replace("/tmp/conflitos.txt", "conflitos.txt");
}

function rodar(arquivos: Record<string, string>): { ok: boolean; arquivos: Record<string, string> } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sync-"));
  for (const [nome, conteudo] of Object.entries(arquivos)) {
    fs.mkdirSync(path.dirname(path.join(dir, nome)), { recursive: true });
    fs.writeFileSync(path.join(dir, nome), conteudo);
  }
  fs.writeFileSync(path.join(dir, "conflitos.txt"), Object.keys(arquivos).join("\n") + "\n");
  fs.writeFileSync(path.join(dir, "resolver.py"), resolvedor());
  let ok = true;
  try {
    execFileSync("python3", ["resolver.py"], { cwd: dir, stdio: "pipe" });
  } catch {
    ok = false;
  }
  const depois: Record<string, string> = {};
  for (const nome of Object.keys(arquivos)) depois[nome] = fs.readFileSync(path.join(dir, nome), "utf8");
  return { ok, arquivos: depois };
}

const conflito = (ours: string, base: string, theirs: string) =>
  `antes\n<<<<<<< HEAD\n${ours}\n||||||| base\n${base}${base ? "\n" : ""}=======\n${theirs}\n>>>>>>> v9.9.9\ndepois\n`;

describe("sync-upstream: resolvedor do apêndice", () => {
  it("acréscimo nos dois lados: fica com os dois blocos, o do original primeiro", () => {
    const r = rodar({ "supabase/baseline.sql": conflito("-- nosso 9001", "", "-- original 0418") });
    expect(r.ok).toBe(true);
    expect(r.arquivos["supabase/baseline.sql"]).toBe("antes\n-- original 0418\n\n-- nosso 9001\ndepois\n");
  });

  it("os dois lados mudaram um trecho que já existia: recusa (vira issue)", () => {
    const r = rodar({
      "supabase/baseline.sql": conflito("create function f() -- nosso", "create function f() -- base", "create function f() -- original"),
    });
    expect(r.ok).toBe(false);
  });

  it("conflito fora do baseline/MANIFEST: recusa (vira issue)", () => {
    const r = rodar({ "lib/qualquer.ts": conflito("a", "", "b") });
    expect(r.ok).toBe(false);
  });
});
