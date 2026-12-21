# sCenter

> **Retome o controle de seus servidores.**
>
> Um painel pra toda a frota: CPU, disco e load em tempo real, CVEs cruzadas
> com NVD + CISA KEV, backups auditados e alertas que disparam antes do
> incidente. Módulos opcionais pra cPanel, Plesk e DirectAdmin.

[![status](https://img.shields.io/badge/status-MVP-blue)](https://github.com/silastammerik/scenter)
[![node](https://img.shields.io/badge/node-22.x-success)](https://nodejs.org)
[![pnpm](https://img.shields.io/badge/pnpm-10.x-orange)](https://pnpm.io)
[![license](https://img.shields.io/badge/license-BUSL%201.1-orange)](#licença)

Site: **[scenter.cloud](https://scenter.cloud)**

---

## O que é

sCenter é um SaaS de **monitoramento de frota Linux** focado em SysAdmins e
times DevOps. Em vez de te dar mais um feed genérico de CVEs ou mais um
dashboard de uptime, o sCenter **cruza vulnerabilidades com o seu inventário**
(kernel, pacotes, painel) e te avisa **antes do exploit virar incidente**.

Quando o servidor tem cPanel/WHM, Plesk Obsidian ou DirectAdmin, o módulo
correspondente é detectado automaticamente e adiciona inventário de contas,
login com 1 clique, status de backups por conta e checks específicos do
painel — mas **o produto não depende disso**: roda em qualquer distro Linux.

## Capacidades

### Detectar
- Recursos a cada 60s: CPU, RAM, disco, network, load (histórico 90 dias com sparklines)
- Probes multi-protocol: HTTP, TCP, DNS, SSL expiry, ICMP — todos via outbound proxy configurável
- Eventos em tempo real via Server-Sent Events (alertas, root logins, backups)
- Inventário completo: OS, kernel, MySQL/MariaDB, MTA, systemd, módulos PHP, IPs, network

### Proteger
- **Monitor de CVEs** com sync contínuo NVD + CISA KEV, cruzado com inventário
- ~30 checks de hardening por servidor (SSH, SSL, sysctl, fail2ban) com fixes aplicáveis pela UI
- Backups consolidados em uma única view, com alertas de falha em 24h

### Responder
- 13 regras de alerta com thresholds editáveis por workspace **E** por servidor
- Notificações nativas no browser (dispara E resolve) + digest diário pra críticos antigos
- Shell scheduling via cron na UI com dry-run e audit
- Terminal in-browser + login WHM/Plesk em 1 clique — tudo auditado

### Outros
- Multi-tenant (workspaces isolados por signup, RBAC owner/admin/user)
- 3 idiomas nativos (pt-BR / en / es) com detecção automática
- Billing AbacatePay (PIX e cartão), trial Pro, plano gratuito permanente
- API v1 com OpenAPI spec + API keys
- **Editor de textos da landing no admin** — overrides por idioma sobre os
  defaults dos JSONs, refletidos na hora (inclusive no HTML server-rendered)

### Performance & SEO (landing)
- **SSR leve do hero** — o backend renderiza o hero (LCP) como HTML real a
  partir de `override(banco) ?? default(json)`, pintado antes do JS; React
  hidrata sem flash (boot inline via `window.__LANDING_BOOT__`). Cache em
  Redis, invalidado no save do admin.
- **Code-split** (landing/app via `React.lazy`) + **i18n lazy** (só
  common/auth/landing eager; namespaces do app sob demanda) — bundle inicial
  da landing ~64% menor.
- **Fontes self-hosted** (Geist woff2 variable), non-blocking, consistentes
  cross-OS; tema/accent aplicados sincronamente no boot (sem flashes).
- SEO: `<noscript>` com hierarquia textual, JSON-LD (Organization/WebSite/
  SoftwareApplication), canonical + hreflang, og:image PNG, robots, sitemap.
- **PageSpeed:** Desempenho 100 (desktop) / 99 (mobile), SEO 100/100.

## Tech stack

**Monorepo** — pnpm + Turborepo

| Camada | Stack |
|---|---|
| Backend | Node 22 · Express · Prisma · Postgres · Redis · BullMQ · tsup |
| Frontend | React 19 · Vite · TailwindCSS 4 · TypeScript strict · i18next |
| Tipos | `@repo/types` (workspace package compartilhado) |
| Agent | Bash puro (sem dependências exóticas), funciona em qualquer distro Linux |
| Deploy | Docker (compose pra VM, manifest pra k8s no futuro) atrás de Cloudflare Tunnel |
| Auth | Cookies HttpOnly (access 15min + refresh 7d com rotação de jti) · blacklist/cutoff no Redis · "sair de todos os dispositivos" · auto-logout por inatividade · Google OAuth opcional |
| Email | SMTP genérico com templates i18n |
| Edge | Cloudflare: Always HTTPS + HSTS, www→apex, security headers, robots gerenciado |

## Estrutura do repo

```
scenter/
├── apps/
│   ├── backend/         # Express + Prisma + BullMQ
│   │   ├── prisma/      # schema declarativo (db push, sem migration files)
│   │   ├── src/
│   │   │   ├── assets/  # agent.sh + install.sh (servidos pela API)
│   │   │   ├── jobs/    # CVE sync, expire trials, purge activities, scheduled shell
│   │   │   ├── lib/     # core: alerts, CVEs, backups, probes, billing, email, landingHtml (SSR)
│   │   │   ├── routes/  # REST endpoints + /v1 público + /_render/landing (SSR)
│   │   │   └── scripts/ # CVE backfill, seed plans
│   │   ├── Dockerfile
│   │   └── .env.docker.example
│   └── frontend/        # React + Vite + Tailwind
│       ├── public/      # favicon, robots, sitemap, logos painel
│       ├── src/
│       │   ├── components/  # ui shared
│       │   ├── features/    # screens decompostos do Dashboard
│       │   ├── locales/     # pt-BR / en / es (11 namespaces; app.ts = bundle lazy)
│       │   ├── pages/       # Landing, Dashboard, Login, Signup, InstallApprove
│       │   └── lib/         # AuthContext, api client, i18n setup
│       ├── Dockerfile
│       └── nginx.conf
├── packages/
│   └── types/           # tipos compartilhados front/back
├── docker-compose.yml
├── DOCKER.md            # operação dev/staging em containers
├── turbo.json
└── package.json
```

## Setup local (dev)

**Pré-requisitos:**
- Node 22.x e pnpm 10.x
- Postgres 16+ rodando localmente
- Redis 7+ rodando localmente

```bash
git clone git@github.com:silastammerik/scenter.git
cd scenter
pnpm install

# Configurar variáveis
cp apps/backend/.env.example apps/backend/.env
cp apps/frontend/.env.example apps/frontend/.env
# (Editar DATABASE_URL, REDIS_URL, etc.)

# Sync do schema no Postgres (declarativo, sem migrations)
pnpm --filter @repo/backend prisma db push
pnpm --filter @repo/backend prisma generate

# Seed dos planos default (free + pro)
pnpm --filter @repo/backend tsx src/scripts/seedPlans.ts

# Subir tudo em paralelo
pnpm dev
```

Backend roda em `:3010`, frontend em `:5173`. Cloudflare Tunnel da minha VM
expõe `app.scenter.cloud` (front) e `api.scenter.cloud` (back).

## Docker

Ver [DOCKER.md](DOCKER.md) pra detalhes — TL;DR:

```bash
cp apps/backend/.env.docker.example apps/backend/.env.docker
# (editar credenciais Postgres/Redis)
docker compose up -d --build
```

Container `scenter-backend` em `:3010`, `scenter-frontend` (nginx) em `:8080`.
Postgres e Redis ficam **no host** (não em container), acessados via
`host.docker.internal`.

## Self-hosted (open source)

Pra rodar a sua própria instância — tudo em container (Postgres, Redis,
backend e frontend), num domínio só:

```bash
git clone https://github.com/silastammerik/scenter
cd scenter
cp .env.example .env   # edite DOMAIN e POSTGRES_PASSWORD
docker compose -f docker-compose.selfhosted.yml up -d --build
```

Depois é só apontar seu domínio (com HTTPS, em um reverse proxy que
mande `X-Forwarded-Proto: https` — Caddy, Traefik, nginx ou LB de
nuvem) pra porta exposta. O painel, a API e a instalação do agent
ficam no mesmo domínio; o admin inicial vem de `ADMIN_EMAIL`/
`ADMIN_PASSWORD` no `.env`. Atualizar: `git pull` + `up -d --build`
(o schema do banco é re-aplicado sozinho no boot).

Sem paywall: todas as features ficam liberadas e não existe tela de
billing, invoices ou upgrade — isso é exclusivo do SaaS.

## Instalação do agent

No servidor Linux que você quer monitorar:

```bash
curl -fsSL https://api.scenter.cloud/agent/install.sh | sudo bash
```

Sem token. O agent abre um *device-code* de 8 caracteres, mostra a URL de
aprovação, e fica em polling até você confirmar no dashboard
(`/install/XXXX-XXXX`). Padrão **gh CLI**.

## Scripts úteis

```bash
pnpm dev                              # tudo em paralelo
pnpm build                            # turbo build
pnpm type-check                       # tsc --noEmit em todos os workspaces
pnpm --filter @repo/backend prisma studio          # GUI do banco
pnpm --filter @repo/frontend exec tsc --noEmit     # type-check só do front
```

## Roadmap

- [x] MVP core (recursos, CVEs, hardening, alertas, backups, probes)
- [x] i18n nas 3 línguas
- [x] Device-code install flow
- [x] Billing AbacatePay + entitlements
- [x] Docker compose pra VM
- [x] Landing reposicionada + reescrita pra conversão
- [x] Decomposição do `Dashboard.tsx` monolítico (Security, ActivityDetail, Help, Admin, Settings)
- [x] Auth endurecido (cookies HttpOnly + refresh rotation + logout-everywhere)
- [x] Editor de textos da landing no admin
- [x] SEO + Performance da landing (SSR do hero, code-split, i18n lazy, self-host fonts) — 100/99
- [ ] Migrar backend de `pnpm dev` (host) pro container Docker (robustez do SSR)
- [ ] Deploy k8s (manifests a partir do compose)
- [ ] API v1 pública estável + SDK
- [ ] Mobile push notifications

## Convenções

- **Strings user-facing nunca em hardcode** — usar `t('namespace:key')` via i18next
- **Backend valida tudo no Zod** antes de tocar o Prisma
- **Frontend tipa via `@repo/types`** — nada de tipo duplicado entre front e back
- **Commits em pt-BR** seguindo conventional commits (`feat:`, `fix:`, `chore:`, etc.)
- **Sem migration files do Prisma** — schema declarativo via `db push`, fonte de verdade é o `schema.prisma`

## Licença

[sCenter](LICENSE) é distribuído sob a **Business Source License 1.1 (BUSL-1.1)** — source-available:

- **Você pode**: usar, modificar, redistribuir e rodar em produção em
  infraestrutura própria (gratuitamente).
- **Você não pode**: oferecer o sCenter (ou sua funcionalidade core) a
  terceiros como serviço hospedado/gestão/assinatura (SaaS) sem licença
  comercial.
- **Após 2030-12-20** (Change Date), esta versão passa a ser licenciada
  sob **AGPL-3.0** automaticamente.

O SaaS comercial segue em [scenter.cloud](https://scenter.cloud). Licenças
comerciais (ex.: operar SaaS) — fale com o autor.

---

**Contato:** contato@example.com · [scenter.cloud](https://scenter.cloud)
