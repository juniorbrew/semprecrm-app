# Customizações SempreCRM

Este repositório é um fork de [melgarafael/DeskcommCRM](https://github.com/melgarafael/DeskcommCRM) (remote `upstream`).
Aqui fica tudo o que difere do original, para que trazer atualizações seja rápido e nada nosso se perca no merge.

## Como trazer atualizações do original

**Automático (toda segunda, 09:00):** `.github/workflows/sync-upstream.yml` confere a última release do DeskcommCRM original. Se ela ainda não estiver na nossa main, o workflow abre o PR `sync/upstream-<tag>` com o merge e dispara o CI nele. O apêndice do `baseline.sql` e o `MANIFEST.md` são unidos (`merge=union`). Conflito em qualquer outro arquivo vira uma issue, e a sincronização é feita à mão. Pode rodar a qualquer hora em Actions → sync-upstream → Run workflow.

> Para o workflow abrir PR, ligue em Settings → Actions → General → Workflow permissions: **Allow GitHub Actions to create and approve pull requests**.

Depois do merge do PR, publique a versão (ver "Como publicar uma versão").

**À mão:**

```bash
git fetch upstream
git checkout -b sync/upstream-AAAA-MM-DD origin/main
git merge upstream/main
```

Resolva os conflitos (normalmente só nos arquivos listados em "Ganchos em arquivos do original"), rode `pnpm typecheck` e `pnpm cercas`, e abra o PR.

## Regras para não colidir com o original

- **Migrations nossas usam a faixa 9000+** e carimbo terminado em `235959` (`AAAAMMDD235959_9NNN_nome.sql`). O original numera sequencialmente abaixo de 9000 e nunca usou esse horário. Um carimbo redondo (`120000`) já colidiu com a 0425 dele.
- Toda migration nossa segue a mesma tríade do original: arquivo em `supabase/migrations/`, linha no `MANIFEST.md` e apêndice idempotente em `supabase/baseline.sql`, antes do bloco `-- ---- VARREDURA anon…`.
- Código novo fica em pastas nossas. Nos arquivos do original, só entram ganchos mínimos, cada um marcado com `SempreCRM` num comentário quando cabe.
- Textos de tela passam por `t()` e ganham a tradução em espanhol em `lib/i18n/dicionario.ts`, na seção `// SempreCRM — …`.

## Funcionalidades

### Empresas-clientes (migration 9001)

Um cliente pessoa jurídica com vários contatos (N:N, um principal por contato), negócios ligados à empresa e preenchimento pelo CNPJ via BrasilAPI.

Arquivos nossos:

- `supabase/migrations/20260926235959_9001_empresas_clientes.sql` (tabelas `companies` e `contact_companies`, coluna `crm_leads.company_id`)
- `lib/empresas/` (CNPJ, BrasilAPI, schemas, handlers, testes)
- `app/api/v1/companies/**` e `app/api/v1/contacts/[id]/companies/route.ts`
- `app/app/companies/**` (lista e detalhe)
- `components/empresas/**`, `components/contacts/EmpresasDoContato.tsx`
- `hooks/empresas/useEmpresas.ts`
- `tests/invariants/empresas-clientes.test.ts`
- `.changes/empresas-clientes-com-varios-contatos.md`

Ganchos em arquivos do original:

- `supabase/baseline.sql` e `supabase/migrations/MANIFEST.md` (apêndice e linha da 9001)
- `lib/audit/actions.ts`: ações `company.*`
- `lib/api/errors.ts`: código `company_exists`
- `lib/schemas/leads.ts` e `app/api/v1/leads/_handler.ts`: `company_id` no negócio
- `lib/navigation/catalogo.ts`: item "Empresas" no grupo CRM e no menu lateral. É o 16º item, um acima do teto do original para 1280x900; a organização pode enxugar o menu na interface por empresa
- `tests/unit/interface-por-empresa.test.ts`: contagem do menu lateral 15 → 16
- `app/app/contacts/[id]/_client.tsx`: bloco de empresas do contato
- `components/kanban/NewLeadDialog.tsx`: seletor de empresa
- `components/kanban/LeadDossier.tsx`: seção Empresa
- `lib/i18n/dicionario.ts`: traduções em espanhol
- `tests/invariants/rls-isolation.test.ts` e `tests/invariants/lgpd-redact-unificado-alcanca-pelo-catalogo.test.ts`: tabelas novas
- `tests/unit/navegacao-registry.test.ts`: "Empresas" nas listas exatas do menu e do hub do CRM
- `tests/unit/novo-lead-escolhe-contato.test.tsx` e `tests/unit/inbox-campos-lead.test.tsx`: mock de `useEmpresas` (o diálogo do negócio ganhou o seletor de empresa)
- `lib/leads/clonar-para-funil.ts`: `company_id` acompanha o negócio na troca de funil
- `tests/unit/branding.test.ts`: host `brasilapi.com.br` declarado

## Correções nossas em código do original

- `supabase/baseline.sql`: o backfill de `ai_pricing` (backfill 0068) passou a usar `distinct on (model_id)` e `on conflict do nothing`. Com o mesmo modelo vindo de dois provedores, reaplicar o baseline numa instalação viva quebrava em `ai_pricing_pkey`. Teste: `tests/invariants/ai-pricing-backfill-com-modelo-repetido.test.ts`. Vale reportar ao original.

### Frequência das automações (migration 9002)

Frequência por regra (toda vez / uma vez por contato / uma vez por atendimento / intervalo), condição "não tem a tag" (`not_contains`) e condição "é o primeiro contato" na mensagem recebida.

Arquivos nossos:

- `supabase/migrations/20260927235959_9002_automacao_frequencia.sql`: `automation_rules.run_frequency`/`cooldown_hours`, tabela `automation_rule_guards` e funções `fn_automacao_reservar`/`fn_automacao_liberar`
- `lib/automation/frequencia.ts` (servidor) e `lib/automation/frequencia-regras.ts` (puro, também usado pela tela), com testes em `lib/automation/frequencia.test.ts`
- `app/api/v1/automation-rules/ignoradas/route.ts`, `hooks/automacao/useIgnoradas.ts` e `components/automacao/IgnoradasPelaFrequencia.tsx`
- `tests/invariants/automacao-frequencia.test.ts`

Ganchos em arquivos do original:

- `lib/automation/engine.ts`: seleciona a frequência, reserva a vez antes de agir, devolve a vez se nada saiu, e calcula `event.primeiro_contato`
- `lib/automation/conditions.ts`: operador `not_contains`
- `lib/schemas/webhooks.ts`: `not_contains`, `run_frequency` e `cooldown_hours`
- `app/api/v1/automation-rules/route.ts`: grava a frequência no POST (o PATCH já repassa o schema)
- `hooks/webhooks/useAutomationRules.ts`: tipos
- `app/app/webhooks/_components/RuleEditor.tsx`: seletor de frequência, "não tem a tag", campo Sim/Não
- `app/app/webhooks/_components/ActivityTab.tsx`: bloco "Não rodaram pela frequência"
- `lib/i18n/dicionario.ts`, `tests/invariants/lgpd-redact-unificado-alcanca-pelo-catalogo.test.ts` (decisão da tabela nova), `tests/invariants/rls-isolation.test.ts` (reserva na prova de isolamento), `tests/unit/atividade-motivo-de-parada-na-tela.test.tsx` (mock do hook novo)

Por que não há status novo em `automation_rule_runs`: o CHECK de status é do original e ele o reconstrói. Um valor nosso faria a migration dele falhar no update. As vezes ignoradas ficam contadas na própria reserva.

## Atualização pela tela (botão "Atualização disponível")

O botão da tela usa o kit (`hostgator-setup-kit/update.sh`) na VPS. O kit lê a última **release publicada** do repositório de onde a VPS clonou o código e baixa as imagens daquela versão. No fork ele aponta para nós:

- `hostgator-setup-kit/_common.sh`: `IMG_NS="ghcr.io/juniorbrew"`, com o mesmo valor no default de `docker-compose.prod.yml` e em `.env.hostgator.example`. No CI do fork, o teste de namespace fica em modo fork e não cobra o literal do original. Localmente, `IMG_NS é o valor literal que este repositório publica` falha, e é esperado.
- `ghcr_status` (imagens privadas): pede o token de pull com a credencial do `docker login ghcr.io` do host.
- `ultima_release_estavel` (repositório privado): consulta a API de release com o token do credential helper do git do host.
- Teste: `tests/unit/kit-fork-privado.test.ts`.

Na VPS, uma vez só: `docker login ghcr.io` (classic token com `read:packages`), credencial do git com um token fine-grained só de leitura deste repositório, e `origin` apontando para `https://github.com/juniorbrew/semprecrm-app.git`.

### Como publicar uma versão

As versões seguem a do original com um sufixo nosso: `v<versão-do-original>-sempre.<n>` (ex.: `v1.51.0-sempre.1`). Assim nunca colidem com as tags do original, e o `n` sobe a cada entrega nossa sobre a mesma base.

```bash
git checkout main && git pull
git tag v1.51.0-sempre.1
git push origin v1.51.0-sempre.1
gh release create v1.51.0-sempre.1 --title "SempreCRM 1.51.0-sempre.1" --notes "..." --latest
```

O push da tag dispara o `publish-image`, que publica as imagens `:1.51.0-sempre.1`. Espere o workflow terminar antes de criar a release: é ela que faz o botão aparecer nas instalações.

## Fora do repositório (VPS)

- `/opt/semprecrm-app/docker-compose.npm.yml`: app, worker e voice-agent entram também na rede `supabase-app_default` (alias `sbdc_private`), para falar com o Supabase próprio (`sbapp-db:5442`).
- nginx `/etc/nginx/sites-available/semprecrm-app`:
  - `manifest.webmanifest` sobrescrito com o nome SempreCRM e a cor `#7c3aed`;
  - `/design` responde 404.

## CI no fork

- **Cota de minutos:** repositório privado tem minutos de Actions contados. Por isso:
  - o `ci.yml` roda só no PR (e por `workflow_dispatch`), e o merge na main não repete a suíte;
  - o `publish-image.yml` só constrói imagem na tag de versão (e por `workflow_dispatch`), não em PR nem em cada merge. O build da tag é o gate do Dockerfile.
- `.github/workflows/ci.yml`: o job `verify-parte` ganhou `pull-requests: read`. Num repositório privado, o passo "A prévia deste PR mediu a main de agora?" precisa dessa permissão para ler os arquivos do PR.
- `.github/workflows/ci.yml`: o passo Typecheck roda com `NODE_OPTIONS=--max-old-space-size=6144`. O runner de repositório privado tem menos memória, e o `tsc` estourava o heap padrão do Node.
- `.github/workflows/ci.yml`: o `verify-parte` roda em 5 partes (`--shard=N/5`) em vez de 3. O runner privado é mais lento, e com 3 partes cada uma passava do orçamento de 12 min.

## Correção em teste do original

- `tests/shell/colisao-de-migration.test.sh`: `unset GITHUB_REF` no início. Os cenários usam PRs de mentira (#7, #8…), e no CI do PR real de mesmo número o gate escondia esse PR como "o seu". Vale reportar ao original.

## Dependabot

`.github/dependabot.yml` está com `open-pull-requests-limit: 0`: sem PRs de versão no fork. As dependências chegam pela sincronização com o original.

## Workflows desligados no fork

Os workflows `acolhida`, `relogio`, `vigia-de-colisao`, `e2e`, `perf` e `release` estão desligados (o `release` do original depende de um GitHub App que só o original tem). Continuam ativos `ci`, `publish-image` (publica em `ghcr.io/juniorbrew/…`) e `sync-upstream` (nosso). O `ci.yml` ganhou `workflow_dispatch` para o `sync-upstream` disparar o CI no PR que ele abre.
