# sCenter frontend — multi-stage: build com pnpm + serve estático em nginx.
#
# Decisão consciente: Vite com `pnpm build` gera assets totalmente estáticos
# (sem SSR), então nginx é mais leve que servir via node. Imagem final
# ~20MB.
#
# `VITE_API_URL` é build-time — fica baked nos JS bundles. Pra mudar entre
# dev/staging/prod, build a imagem com `--build-arg VITE_API_URL=<url>` ou
# rebuilda no CI por ambiente. Em k8s, isso costuma virar um ConfigMap +
# script de entrypoint que reescreve um placeholder, mas o nosso uso atual
# tem URL fixa por ambiente, então build-time basta.

ARG VITE_API_URL=https://api.scenter.cloud
ARG VITE_APP_URL=https://app.scenter.cloud
# Build self-hosted (open source): esconde telas comerciais (billing,
# invoices, pricing da landing, admin de planos/billing/financeiro).
# O docker-compose.selfhosted.yml passa `VITE_SELF_HOSTED=true`.
ARG VITE_SELF_HOSTED=false
# Config de nginx a copiar p/ runtime. Default = a da VM (host.docker.internal).
# Self-hosted passa apps/frontend/nginx.selfhosted.conf (proxy de /api,
# /agent e /admin/queues pro serviço `backend` da rede do compose).
ARG NGINX_CONF=apps/frontend/nginx.conf

# ── Stage 1: builder ─────────────────────────────────────────────────
FROM node:22-alpine AS builder

RUN corepack enable && corepack prepare pnpm@latest --activate

WORKDIR /repo

COPY pnpm-workspace.yaml package.json pnpm-lock.yaml turbo.json* ./
COPY apps/frontend/package.json ./apps/frontend/
COPY apps/backend/package.json ./apps/backend/
COPY packages/types/package.json ./packages/types/

RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

COPY packages/types ./packages/types
COPY apps/frontend ./apps/frontend

# Vite injeta `import.meta.env.VITE_*` no bundle no build.
# Self-hosted (domínio único) passa os dois VAZIOS: o front usa a
# origem atual e o nginx faz o proxy de /api + /agent pro backend.
ARG VITE_API_URL
ARG VITE_APP_URL
ARG VITE_SELF_HOSTED
ENV VITE_API_URL=${VITE_API_URL}
ENV VITE_APP_URL=${VITE_APP_URL}
ENV VITE_SELF_HOSTED=${VITE_SELF_HOSTED}

RUN cd apps/frontend && pnpm build

# ── Stage 2: nginx ───────────────────────────────────────────────────
FROM nginx:1.27-alpine AS runtime

# Default config do nginx serve /usr/share/nginx/html — sobrescreve com
# nossa config que faz SPA fallback (qualquer rota desconhecida → index.html)
# e ativa gzip pros assets. `NGINX_CONF` seleciona a variante (VM vs
# self-hosted — ver ARG no topo).
ARG NGINX_CONF
COPY ${NGINX_CONF} /etc/nginx/conf.d/default.conf
COPY --from=builder /repo/apps/frontend/dist /usr/share/nginx/html

EXPOSE 80

# nginx:alpine já tem CMD ["nginx", "-g", "daemon off;"] por default.
