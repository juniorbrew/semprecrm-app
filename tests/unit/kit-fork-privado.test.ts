/**
 * KIT DE ATUALIZAÇÃO COM REPOSITÓRIO E IMAGENS PRIVADOS (SempreCRM).
 *
 * O kit do original supõe tudo público: a API de release sem credencial e o
 * token de pull do GHCR anônimo. No fork privado as duas respondem 404/401, e o
 * botão "Atualização disponível" nunca achava versão nem imagem. As mudanças em
 * `hostgator-setup-kit/_common.sh`:
 *
 *  - `ghcr_status` pede o token com a credencial que o `docker login` guardou;
 *  - `ultima_release_estavel` manda o token que o `git fetch` usa.
 *
 * Sem credencial, as duas seguem anônimas, exatamente como no original.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = path.resolve(__dirname, "../..");

function bash(script: string, env: Record<string, string> = {}): string {
  return execFileSync("bash", ["-c", script], {
    cwd: RAIZ,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

// O dublê de curl registra os argumentos (um por linha) e responde como o registry/API.
const CURL_DUBLE = `
  curl() {
    printf '%s\\n' "$@" >> "$log"
    local arg
    for arg in "$@"; do
      case "$arg" in
        https://*/token[?]*) printf '{"token":"teste"}'; return;;
        https://*/v2/*) printf '200'; return;;
        https://api.github.com/*) printf '{"tag_name":"v9.9.9-sempre.1"}'; return;;
      esac
    done
    return 1
  }
  log=$(mktemp)
  trap 'rm -f "$log"' EXIT
`;

describe("ghcr_status com imagens privadas", () => {
  it("usa a credencial do docker login quando existe", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-"));
    fs.writeFileSync(
      path.join(dir, "config.json"),
      '{\n\t"auths": {\n\t\t"ghcr.io": {\n\t\t\t"auth": "dXNlcjp0b2tlbg=="\n\t\t}\n\t}\n}\n',
    );
    const saida = bash(
      `source hostgator-setup-kit/_common.sh
       ${CURL_DUBLE}
       ghcr_status deskcommcrm 1.2.3 >/dev/null
       cat "$log"`,
      { DOCKER_CONFIG: dir },
    );
    expect(saida).toContain("Authorization: Basic dXNlcjp0b2tlbg==");
  });

  it("sem docker login segue anônimo, como no original", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-"));
    const saida = bash(
      `source hostgator-setup-kit/_common.sh
       ${CURL_DUBLE}
       printf '%s|' "$(ghcr_status deskcommcrm 1.2.3)"
       cat "$log"`,
      { DOCKER_CONFIG: dir },
    );
    expect(saida.startsWith("200|")).toBe(true);
    // O `Bearer` do manifesto é do original; o nosso é o `Basic` do pedido de token.
    expect(saida).not.toContain("Authorization: Basic");
  });
});

describe("ultima_release_estavel com repositório privado", () => {
  const GIT_DUBLE = (senha: string) => `
    git() {
      case "$1" in
        config) printf 'https://github.com/juniorbrew/semprecrm-app.git\\n';;
        credential) ${senha ? `printf 'protocol=https\\nhost=github.com\\nusername=x\\npassword=${senha}\\n'` : "return 1"};;
      esac
    }
  `;

  it("manda o token do credential helper e lê a release do fork", () => {
    const saida = bash(
      `source hostgator-setup-kit/_common.sh
       ${CURL_DUBLE}
       ${GIT_DUBLE("tok-leitura")}
       printf '%s|' "$(ultima_release_estavel)"
       cat "$log"`,
    );
    expect(saida.startsWith("v9.9.9-sempre.1|")).toBe(true);
    expect(saida).toContain("Authorization: Bearer tok-leitura");
    expect(saida).toContain("https://api.github.com/repos/juniorbrew/semprecrm-app/releases/latest");
  });

  it("sem credencial a consulta segue anônima", () => {
    const saida = bash(
      `source hostgator-setup-kit/_common.sh
       ${CURL_DUBLE}
       ${GIT_DUBLE("")}
       ultima_release_estavel >/dev/null
       cat "$log"`,
    );
    expect(saida).not.toContain("Authorization");
  });
});
