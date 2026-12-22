# sCenter backend — multi-stage build.
#
# Stage 1 (builder): instala pnpm workspace, gera Prisma client, compila
# com tsup, depois usa `pnpm deploy` pra extrair só o backend + prod deps
# resolvidos num diretório standalone.
# Stage 2 (runtime): só o output do deploy + assets compilados.
#
# Postgres e Redis FICAM NO HOST (decisão consciente — dev/staging atual
# usa os serviços já instalados na VM). O container conecta via
# `host.docker.internal` que o docker-compose mapeia pro gateway do host.
# DATABASE_URL / REDIS_URL vão na env, sem hardcode no Dockerfile.

# ── Stage 1: builder ─────────────────────────────────────────────────
FROM node:22-alpine AS builder

# pnpm via corepack, na versão de package.json#packageManager (e não `latest`:
# um major novo do pnpm quebraria o build sem nenhuma mudança no repo).
RUN corepack enable && corepack prepare pnpm@10.16.1 --activate

WORKDIR /repo

# Manifests primeiro pro cache de `pnpm install` invalidar só quando
# dependências mudam, não a cada commit de código.
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml turbo.json* ./
COPY apps/backend/package.json ./apps/backend/
COPY apps/frontend/package.json ./apps/frontend/
COPY packages/types/package.json ./packages/types/

RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

# Agora o source dos pacotes que o backend precisa.
COPY packages/types ./packages/types
COPY apps/backend ./apps/backend

# Prisma client é gerado dentro de node_modules — precisa do schema.
RUN cd apps/backend && pnpm prisma generate

# tsup compila pra dist/ + copia src/assets/agent.sh pra dist/assets/ via
# onSuccess do tsup.config.ts.
RUN cd apps/backend && pnpm build

# `pnpm deploy` resolve symlinks do .pnpm/ e produz um diretório auto-contido
# com node_modules de PROD only. É o que o k8s/docker precisa — sem
# referências cross-workspace.
# `--legacy`: pnpm v10 mudou o default de deploy
# pra exigir inject-workspace-packages. --legacy mantém o comportamento antigo
# (deploy sem injeção), que é o que precisamos aqui.
RUN cd apps/backend && pnpm deploy --legacy --filter=backend --prod /deploy

# ── Stage 2: runtime ─────────────────────────────────────────────────
FROM node:22-alpine AS runtime

# Prisma engine no Alpine precisa do openssl + libstdc++ pra rodar.
# `apk upgrade`: correções do Alpine que a imagem base ainda não trouxe.
RUN apk upgrade --no-cache && apk add --no-cache openssl libstdc++ iputils-ping \
  && ping -V | grep -q iputils

# Runtime só executa `node`: sem npm, corepack e yarn da imagem base, que
# trazem dependências próprias (ex.: tar) com CVEs que não são nossas.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
  && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    /usr/local/bin/pnpm /usr/local/bin/pnpx /usr/local/bin/yarn /usr/local/bin/yarnpkg

WORKDIR /app

# Não-root — boa prática em VM, obrigatório em k8s restricted.
RUN addgroup -g 1001 -S scenter && adduser -u 1001 -S scenter -G scenter

# /app/data: diretório de estado local (ex.: secret do JWT gerado no
# 1º boot do self-hosted). Criado no build e chown pro user: quando o
# compose monta um volume aqui, o usuário não-root precisa gravar.
RUN mkdir -p /app/data && chown scenter:scenter /app/data

# Copia o output do deploy + dist compilado + prisma schema.
COPY --from=builder --chown=scenter:scenter /deploy ./
COPY --from=builder --chown=scenter:scenter /repo/apps/backend/dist ./dist
COPY --from=builder --chown=scenter:scenter /repo/apps/backend/prisma ./prisma

# Locales do frontend (landing.json) — fonte dos textos DEFAULT que o SSR do
# hero usa (override ?? default). Lidos via fs por landingDefaults.ts em
# /app/locales. Copiados direto do build context (não do builder).
COPY --chown=scenter:scenter apps/frontend/src/locales ./locales

# CHANGELOG.md (release-please) — servido em /api/changelog pra área "Novidades".
# Lido via fs por changelog.ts em /app/CHANGELOG.md.
COPY --chown=scenter:scenter CHANGELOG.md ./CHANGELOG.md

# Prisma Client GERADO — o `pnpm deploy --prod` traz só o stub (prisma é devDep,
# não vem no --prod, e o client gerado por `prisma generate` no builder não é
# empacotado pelo deploy). Copiamos o client gerado do builder pro mesmo path
# (.pnpm hash idêntico, mesmo lockfile). ⚠️ Se subir a versão do prisma, o hash
# muda — atualizar este caminho.
COPY --from=builder --chown=scenter:scenter \
  /repo/node_modules/.pnpm/@prisma+client@6.19.3_prisma@6.19.3_typescript@5.9.3__typescript@5.9.3/node_modules/.prisma \
  /app/node_modules/.pnpm/@prisma+client@6.19.3_prisma@6.19.3_typescript@5.9.3__typescript@5.9.3/node_modules/.prisma

USER scenter

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

# `--insecure-http-parser` espelha o `pnpm start` do package.json — alguns
# agent installs sob proxies de cliente mandam headers fora do padrão que
# o parser strict do Node rejeita. Sem isso quebra coleta de heartbeat.
# Schema é aplicado via `prisma db push` manualmente (declarativo, sem migration
# files; no self-hosted quem aplica é o serviço `db-init` do compose). Aqui só
# sobe o servidor.
CMD ["sh", "-c", "node --insecure-http-parser dist/index.js"]
