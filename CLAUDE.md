# sCenter — instruções pro Claude

Monorepo **pnpm + Turborepo**. Backend Express + Prisma + Postgres + Redis (`apps/backend`), frontend React 19 + Vite + Tailwind 4 (`apps/frontend`), tipos compartilhados em `packages/types`.

## ⚠️ Build / deploy = Docker — NUNCA `pnpm build` no host

O sCenter roda em **containers** na VM (`docker-compose.yml` na raiz):

- `scenter-frontend` — nginx servindo o build estático do Vite, em `127.0.0.1:8080`.
- `scenter-backend` — `network_mode: host`, escuta `:3010`; schema aplicado com `prisma db push` (sem migration files; no self-hosted, pelo serviço `db-init`).
- Cloudflare Tunnel: `app.scenter.cloud` → `:8080`, `api.scenter.cloud` → `:3010`.

**O build real acontece DENTRO da imagem** — o Dockerfile do frontend é multi-stage e roda `pnpm build` no estágio builder. O `dist/` gerado no host **não é servido por ninguém**. Portanto:

- ❌ **NUNCA** rode `pnpm build` / `vite build` / `turbo build` no host pra "publicar" — é redundante e não vai pro container.
- ✅ Pra publicar mudanças: **`docker compose up -d --build <frontend|backend>`**.
- ✅ Pra só validar tipos rápido (no host, ok): `pnpm type-check`.
- O `tsc` roda no build → um erro de tipo em **qualquer** arquivo do projeto bloqueia o build inteiro.
- Primeira ação ao receber "build/rebuild/run/deploy": `docker ps` + olhar o `docker-compose.yml`.

Detalhes (e o truque de `git worktree` pra publicar um subconjunto sem arrastar WIP de outras sessões): ver a memória `project_deploy_containers.md`.

## Como trabalhar aqui

- Responda ao usuário em **pt-BR**.
- **Não edite código por conta própria**: pesquise, apresente o plano, espere aprovação.
- Toda string user-facing via i18n: `t('namespace:key')` — nunca hardcode pt-BR inline. Source-of-truth é `pt-BR`; ao adicionar uma key, traduza `en` e `es` no mesmo PR.
- Gitflow: `develop` (default) → `main`; release manual: bump de versão nos 4 `package.json`, seção nova no `CHANGELOG.md` (mesmo formato das anteriores, é o que a tela "Novidades" lê) e tag `vX.Y.Z`.

## Contexto rápido

- Só self-hosted: sem planos, limites nem cobrança (o módulo de billing foi removido).
- Arquitetura/modelos/rotas completos: ver a memória `PROJECT_OVERVIEW.md`.
