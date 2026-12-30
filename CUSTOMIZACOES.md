# Customizações SempreCRM

Fork de [melgarafael/DeskcommCRM](https://github.com/melgarafael/DeskcommCRM) (remote `upstream`).
Aqui fica tudo o que difere do original, para que trazer atualizações seja rápido e nada nosso se perca.

Recomeçado em 2026-12-23 a partir da `v1.173.0`. O fork anterior (base 1.53.0, com Empresas-clientes
e Frequência das automações) está guardado na tag `legado-v1.51`.

## Regra de ouro

Antes de mexer no código, veja se dá por **tela** (Configurações › Marca, CSS personalizado) ou por
**extensão** (`docs/doctrine/extensoes.md`). Fork só para o que nenhuma das duas resolve.
Código novo fica em pastas nossas; nos arquivos do original, só ganchos mínimos marcados `SempreCRM`.

## Fiação do fork (arquivos do original que mudamos)

- `hostgator-setup-kit/_common.sh`: `IMG_NS="ghcr.io/juniorbrew"`.
- `docker-compose.prod.yml` e `.env.hostgator.example`: imagens default em `ghcr.io/juniorbrew/...`.
- `.github/dependabot.yml`: `open-pull-requests-limit: 0` (dependências chegam pela sincronização).
- `.github/workflows/ci.yml`: gatilho `workflow_dispatch` (o sync dispara o CI no PR que abre).
- `.github/workflows/sync-upstream.yml` (nosso): toda segunda confere a última release do original
  e abre o PR `sync/upstream-<tag>`. Conflito fora do apêndice do baseline/MANIFEST vira issue.

## Como publicar uma versão

Versões: `v<versão-do-original>-sempre.<n>` (ex.: `v1.173.0-sempre.1`).

```bash
git checkout main && git pull
git tag v1.173.0-sempre.1 && git push origin v1.173.0-sempre.1
# espere o workflow publish-image terminar
gh release create v1.173.0-sempre.1 --title "SempreCRM 1.173.0-sempre.1" --notes "..." --latest
```

A release é o que faz o botão "Atualização disponível" aparecer na VPS.

## Na VPS

`origin` do clone em `/root/deskcommcrm` aponta para `https://github.com/juniorbrew/semprecrm-app.git`
e `APP_IMAGE`/`WORKER_IMAGE`/`SCHEDULER_IMAGE` do `.env` para `ghcr.io/juniorbrew/...` (repositório e
imagens públicos: sem token).

## Funcionalidades nossas

- **Empresa na conversa** (módulo "Empresas e pessoas"): bloco Empresa no painel da conversa e na
  ficha do contato, vínculo direto contato → empresa (`contacts.company_id`) e histórico da empresa.
  - Nossos: `lib/crm-b2b/empresa-do-contato.ts`, `components/crm-b2b/EmpresaDoContato.tsx` e
    `HistoricoDaEmpresa.tsx`, rotas `contacts/[id]/empresa` e `companies/[id]/historico`.
  - Ganchos no original (marca `SempreCRM`): `CRMSidePanel.tsx`, `modulos-da-lateral.ts`,
    `abas-do-contato.ts`, telas de contato e de empresa, `EmpresaDaProspeccao.tsx`, `export-collector.ts`.

Próximas: frequência das automações (do legado) e paleta de cores por usuário.
