# Customizações SempreCRM

Este repositório é um fork de [melgarafael/DeskcommCRM](https://github.com/melgarafael/DeskcommCRM) (remote `upstream`).
Aqui fica tudo o que difere do original, para que trazer atualizações seja rápido e nada nosso se perca no merge.

## Como trazer atualizações do original

```bash
git fetch upstream
git checkout -b sync/upstream-AAAA-MM-DD origin/main
git merge upstream/main
```

Resolva os conflitos (normalmente só nos arquivos listados em "Ganchos em arquivos do original"), rode `pnpm typecheck` e `pnpm cercas`, e abra o PR.

## Regras para não colidir com o original

- **Migrations nossas usam a faixa 9000+** (`AAAAMMDDhhmmss_9NNN_nome.sql`). O original numera sequencialmente abaixo disso, então nunca há número repetido.
- Toda migration nossa segue a mesma tríade do original: arquivo em `supabase/migrations/`, linha no `MANIFEST.md` e apêndice idempotente em `supabase/baseline.sql`, antes do bloco `-- ---- VARREDURA anon…`.
- Código novo fica em pastas nossas. Nos arquivos do original, só entram ganchos mínimos, cada um marcado com `SempreCRM` num comentário quando cabe.
- Textos de tela passam por `t()` e ganham a tradução em espanhol em `lib/i18n/dicionario.ts`, na seção `// SempreCRM — …`.

## Funcionalidades

### Empresas-clientes (migration 9001)

Um cliente pessoa jurídica com vários contatos (N:N, um principal por contato), negócios ligados à empresa e preenchimento pelo CNPJ via BrasilAPI.

Arquivos nossos:

- `supabase/migrations/20260926120000_9001_empresas_clientes.sql` (tabelas `companies` e `contact_companies`, coluna `crm_leads.company_id`)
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

## Fora do repositório (VPS)

- `/opt/semprecrm-app/docker-compose.npm.yml`: app, worker e voice-agent entram também na rede `supabase-app_default` (alias `sbdc_private`), para falar com o Supabase próprio (`sbapp-db:5442`).
- nginx `/etc/nginx/sites-available/semprecrm-app`:
  - `manifest.webmanifest` sobrescrito com o nome SempreCRM e a cor `#7c3aed`;
  - `/design` responde 404.

## CI no fork

- `.github/workflows/ci.yml`: o job `verify-parte` ganhou `pull-requests: read`. Num repositório privado, o passo "A prévia deste PR mediu a main de agora?" precisa dessa permissão para ler os arquivos do PR.
- `.github/workflows/ci.yml`: o passo Typecheck roda com `NODE_OPTIONS=--max-old-space-size=6144`. O runner de repositório privado tem menos memória, e o `tsc` estourava o heap padrão do Node.
- `.github/workflows/ci.yml`: o `verify-parte` roda em 5 partes (`--shard=N/5`) em vez de 3. O runner privado é mais lento, e com 3 partes cada uma passava do orçamento de 12 min.

## Workflows desligados no fork

Os workflows `acolhida`, `relogio`, `vigia-de-colisao`, `e2e` e `perf` estão desligados. Continuam ativos `ci`, `publish-image` (publica em `ghcr.io/juniorbrew/…`) e `release`.
