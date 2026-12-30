**English** · [Português](docs/pt-BR/README.md) · [Español](docs/es/README.md)

# sCenter

> **Take back control of your servers.**
>
> One panel for the whole fleet: CPU, disk and load in real time, CVEs
> cross-checked against NVD, CISA KEV, cve.now and distro advisories, audited
> backups and alerts that fire before the incident. Optional modules for
> cPanel, Plesk and DirectAdmin.

[![version](https://img.shields.io/badge/version-2.0.1-blue)](https://github.com/silastammerik/scenter)
[![node](https://img.shields.io/badge/node-22.x-success)](https://nodejs.org)
[![pnpm](https://img.shields.io/badge/pnpm-10.x-orange)](https://pnpm.io)
[![license](https://img.shields.io/badge/license-MIT-green)](#license)
[![Follow @silastisilva on X](https://img.shields.io/badge/Follow-%40silastisilva-000000?logo=x&logoColor=white)](https://x.com/silastisilva)

**Self-hosted and open source.** News and releases: follow **[@silastisilva on X](https://x.com/silastisilva)**.

![sCenter dashboard: servers, critical CVEs, alerts and recent activity](docs/dashboard.png)

---

## What it is

sCenter is a **Linux fleet monitor** for SysAdmins and DevOps teams, which
you run **on your own server**.

Instead of giving you one more generic CVE feed or one more uptime
dashboard, sCenter **cross-checks vulnerabilities against your inventory**
(kernel, packages, panel) and warns you **before the exploit becomes an
incident**.

When the server runs cPanel/WHM, Plesk Obsidian or DirectAdmin, the matching
module is detected automatically and adds account inventory, 1-click login,
per-account backup status and panel-specific checks. But **the product does
not depend on that**: it runs on any Linux distro.

## How it works

A bash agent runs on each Linux server and sends the panel, every 60s, what
is happening there. The panel cross-checks that data against the
vulnerability feeds (NVD, CISA KEV, cve.now and the Ubuntu, Debian and Red Hat
advisories) and shows you what needs attention:

```mermaid
flowchart LR
    A["Bash agent<br/>(on the server)"] -->|"metrics + inventory<br/>over HTTPS, every 60s"| B["sCenter<br/>(on your domain)"]
    C["NVD · CISA KEV · cve.now<br/>distro advisories"] -->|"continuous sync"| B
    B --> D["Web panel: fleet, CVEs,<br/>hardening, backups, terminal"]
```

In practice, here is what the project does for you:

- **The fleet on 1 screen**: CPU, RAM, disk, network and load in real time,
  with 90 days of history per server
- **CVEs from your inventory, not from a generic feed**: you only see a
  vulnerability that affects a kernel, package or panel you actually have
  running; the ones in CISA KEV (under active exploitation) get priority
- **Alerts before the incident**: 13 rules with thresholds editable per
  workspace and per server, browser notifications and a daily digest
- **Hardening**: ~30 checks per server (SSH, SSL, sysctl, fail2ban) with
  fixes you can apply from the UI
- **Backups**: a consolidated view of all servers, with an alert if a
  backup has been failing for 24h
- **Audited remote action**: terminal in the browser, jobs scheduled from
  the UI, 1-click login to WHM/Plesk
- **Hosting panels** (optional, auto-detected): cPanel/WHM, Plesk Obsidian
  and DirectAdmin: account inventory, per-account backup status and
  panel-specific checks

## Getting started: self-hosted

Everything runs in containers (Postgres, Redis, backend and frontend) and
lives on **a single domain**: panel, API and agent installation.

**Prerequisites:** a server with Docker + Compose and a domain with HTTPS
(a reverse proxy such as Caddy, Traefik, nginx or a cloud LB that sends
`X-Forwarded-Proto: https`).

```bash
git clone https://github.com/silastammerik/scenter
cd scenter
cp .env.example .env
# edit: DOMAIN, POSTGRES_PASSWORD, ADMIN_EMAIL, ADMIN_PASSWORD
docker compose -f docker-compose.selfhosted.yml up -d --build
```

Then just point the domain to the exposed port (default `80`). That's it:

- **The initial admin** is created on the 1st boot from `ADMIN_EMAIL`/
  `ADMIN_PASSWORD` (password with 12+ characters, an uppercase letter, a
  number and a special character). The workspace and account are created
  along with it. The variables only apply on the 1st boot (empty users
  table). After that, they are ignored.
- **JWT_SECRET**: leave it empty. The backend generates a strong one on the
  1st boot and persists it in the data volume (same secret on every restart).
- **Updating**: `git pull` + `up -d --build`. The database schema is
  re-applied by itself on boot (declarative, idempotent).
- **No paywall**: every feature is unlocked for everyone. There are no
  plans, limits or billing.

### Additional users

- The initial admin comes from the `.env` (above).
- Other users create an account through the signup on the landing page
  (password). The verification code is sent **by email**, so you need to
  configure an email provider first: **Admin → E-mail** screen (your own
  SMTP, mail.baby or Amazon SES). Without email configured, signup returns
  503.
- Alternative: **Google OAuth** (**Admin → Login Google** screen). The user
  signs in or creates an account directly with Google, with no verification
  email.
- To close sign-up, set `SIGNUP_ENABLED=false` in the `.env` and run
  `up -d` again. Existing accounts keep signing in.

Full list of `.env` variables: see [`.env.example`](.env.example)
(the optional `NVD_API_KEY` and `CVE_NOW_API_KEY` speed up and broaden the
CVE sync).

## Features

### Detect
- Resources every 60s: CPU, RAM, disk, network, load (90 days of history with sparklines)
- Multi-protocol probes: HTTP, TCP, DNS, SSL expiry, ICMP, all through a configurable outbound proxy
- Real-time events via Server-Sent Events (alerts, root logins, backups)
- Full inventory: OS, kernel, MySQL/MariaDB, MTA, systemd, PHP modules, IPs, network

### Protect
- **CVE monitor** with continuous sync of NVD, CISA KEV, cve.now and distro advisories (Ubuntu USN, Debian DSA, Red Hat), cross-checked against the inventory
- **CVE auto-apply** (optional): a per-workspace policy by severity installs the security updates in a daily window or right after detection; the first run on each server is a dry run
- ~30 hardening checks per server (SSH, SSL, sysctl, fail2ban) with fixes you can apply from the UI
- Backups consolidated in a single view, with failure alerts within 24h

### Respond
- 13 alert rules with thresholds editable per workspace **AND** per server
- Native browser notifications (on fire AND on resolve) + a daily digest for old critical alerts
- Shell scheduling via cron in the UI with dry-run and audit
- In-browser terminal + 1-click WHM/Plesk login, all audited
- Agent uninstall with one command: `sudo /opt/scenter/agent.sh --uninstall`

### Other
- Multi-tenant (workspaces isolated per signup, RBAC owner/admin/user)
- 3 native languages (pt-BR / en / es) with automatic detection; community
  languages are welcome (see [Translations](#translations))
- API v1 with OpenAPI spec + API keys
- **Landing page text editor in the admin**: per-language overrides on top
  of the JSON defaults, reflected instantly (including in the
  server-rendered HTML)
- **Roadmap board**: signed-in users suggest and vote on features; an admin
  moderates
- **Support tickets** with attachments and email notifications
- **Email** via your own SMTP, mail.baby or Amazon SES (one active provider,
  set in the admin)

### Performance & SEO (landing)
- **Lightweight SSR of the hero**: the backend renders the hero (LCP) as
  real HTML from `override(database) ?? default(json)`, painted before the
  JS; React hydrates with no flash (inline boot via
  `window.__LANDING_BOOT__`). Cached in Redis, invalidated when the admin
  saves.
- **Code-split** (landing/app via `React.lazy`) + **lazy i18n** (languages
  are discovered by folder; `common`, `auth` and `landing` are bundled, the
  rest loads on demand): the initial landing bundle is ~64% smaller.
- **Self-hosted fonts** (Geist woff2 variable), non-blocking, consistent
  cross-OS; theme/accent applied synchronously on boot (no flashes).
- SEO: `<noscript>` with a text hierarchy, JSON-LD (Organization/WebSite/
  SoftwareApplication), canonical + hreflang, og:image PNG, robots.
- **PageSpeed:** Performance 100 (desktop) / 99 (mobile), SEO 100/100.

## Tech stack

**Monorepo**: pnpm + Turborepo

| Layer | Stack |
|---|---|
| Backend | Node 22 · Express · Prisma · Postgres · Redis · BullMQ · tsup |
| Frontend | React 19 · Vite · TailwindCSS 4 · TypeScript strict · i18next |
| Types | `@repo/types` (shared workspace package) |
| Agent | Pure Bash (no exotic dependencies), works on any Linux distro |
| Deploy | Docker Compose (everything in containers; VM variant: Postgres/Redis on the host) |
| Auth | HttpOnly cookies (access 15min + refresh 7d with jti rotation) · blacklist/cutoff in Redis · "sign out of all devices" · auto-logout on inactivity · optional Google OAuth |
| Email | SMTP (any server), mail.baby or Amazon SES, with i18n templates. Used for user signup and alerts |

## Repo structure

```
scenter/
├── apps/
│   ├── backend/         # Express + Prisma + BullMQ
│   │   ├── prisma/      # declarative schema (db push, no migration files)
│   │   ├── src/
│   │   │   ├── assets/  # agent.sh, install.sh, uninstall.sh (served by the API)
│   │   │   ├── jobs/    # CVE sync, CVE auto-apply, agent offline sweep, purges, scheduled shell
│   │   │   ├── lib/     # core: alerts, CVEs, backups, probes, email, tickets, roadmap, landingHtml (SSR)
│   │   │   ├── routes/  # REST endpoints + public /v1 + /_render/landing (SSR)
│   │   │   └── scripts/ # CVE backfill
│   │   ├── Dockerfile
│   │   └── .env.example
│   └── frontend/        # React + Vite + Tailwind
│       ├── public/      # favicon, robots, panel logos
│       ├── src/
│       │   ├── components/  # shared ui
│       │   ├── features/    # screens split out of the Dashboard
│       │   ├── locales/     # one folder per language (pt-BR/, en/, es/), one JSON per namespace
│       │   ├── pages/       # Landing, Dashboard, Login, Signup, InstallApprove
│       │   ├── lib/         # AuthContext, api client, router, locale helpers
│       │   └── i18n.ts      # i18next setup (languages discovered by folder)
│       ├── Dockerfile
│       ├── nginx.conf             # VM variant
│       └── nginx.selfhosted.conf  # self-hosted (proxies /api and /agent to the backend)
├── packages/
│   └── types/           # types shared between front and back
├── scripts/             # i18n-check.mjs, i18n-new.mjs (pnpm i18n:check / i18n:new)
├── docs/                # pt-BR/ and es/ translations, TRANSLATING.md
├── .env.example                     # self-hosted (docker-compose.selfhosted.yml)
├── docker-compose.yml               # VM variant (Postgres/Redis on the host)
├── docker-compose.selfhosted.yml    # everything in containers (recommended)
├── DOCKER.md            # running in containers
├── LICENSE              # MIT
├── turbo.json
└── package.json
```

## Local setup (dev)

**Prerequisites:** Node 22.x, pnpm 10.x, Postgres 16+ and Redis 7+ running.

```bash
git clone https://github.com/silastammerik/scenter
cd scenter
pnpm install

cp apps/backend/.env.example apps/backend/.env
cp apps/frontend/.env.example apps/frontend/.env
# (edit DATABASE_URL, REDIS_URL etc. in the backend .env)

# sync the schema to Postgres (declarative, no migrations)
pnpm --filter @scenter/backend prisma db push
pnpm --filter @scenter/backend prisma generate

# start everything in parallel
pnpm dev
```

Backend on `:3010` (the `.env.example` default; change it with `PORT`),
frontend on `:5174` (Vite proxies `/api` and `/agent` to the backend).

## Docker

- **Self-hosted**: [docker-compose.selfhosted.yml](docker-compose.selfhosted.yml),
  see the [Getting started](#getting-started-self-hosted) section.
- **VM variant with Postgres/Redis on the host**: `docker-compose.yml`,
  see [DOCKER.md](DOCKER.md).

## Installing the agent

On the Linux server you want to monitor:

```bash
# self-hosted: your domain
curl -fsSL https://YOUR-DOMAIN.com/agent/install.sh | sudo bash
```

No token. The agent opens an 8-character *device code*, shows the approval
URL, and keeps polling until you confirm in the dashboard
(`/install/XXXX-XXXX`). The **gh CLI** pattern.

### Windows (new)

Windows support is new. The agent is a PowerShell script (no binary, no
third-party modules) for Windows Server 2016, 2019, 2022 and 2025 and
Windows 10/11, on Windows PowerShell 5.1 or PowerShell 7. In a PowerShell
opened **as administrator**:

```powershell
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
irm https://YOUR-DOMAIN.com/agent/install.ps1 | iex
```

Same device-code flow. The installer refuses to run without elevation and only
accepts HTTPS. It installs to `C:\Program Files\sCenter`, keeps the token in
`C:\ProgramData\sCenter` (DPAPI, ACL for SYSTEM and Administrators only) and
registers two Scheduled Tasks that run as SYSTEM. To remove it, run
`irm https://YOUR-DOMAIN.com/agent/uninstall.ps1 | iex` the same way.
Manual test checklist: [docs/windows-agent-test-checklist.md](docs/windows-agent-test-checklist.md).

## Useful scripts

```bash
pnpm dev                                        # everything in parallel
pnpm build                                      # turbo build
pnpm type-check                                 # tsc --noEmit in all workspaces
pnpm --filter @scenter/backend prisma studio    # database GUI
pnpm --filter @scenter/frontend exec tsc --noEmit  # type-check the frontend only
```

## Roadmap

- [x] MVP core (resources, CVEs, hardening, alerts, backups, probes)
- [x] i18n in 3 languages (pt-BR / en / es)
- [x] Device-code install flow
- [x] Self-hosted in containers (1 domain, no paywall)
- [ ] Published container images (GHCR) + CI
- [ ] Agent signing (ed25519)
- [ ] Stable public API v1 + SDK
- [ ] Mobile push notifications
- [ ] Manifests for k8s

## Conventions

- **User-facing strings are never hardcoded**: use `t('namespace:key')` via i18next
- **The backend validates everything with Zod** before touching Prisma
- **The frontend is typed via `@repo/types`**: no types duplicated between front and back
- **Commits in pt-BR** following conventional commits (`feat:`, `fix:`, `chore:`, etc.)
- **No Prisma migration files**: declarative schema via `db push`, the source of truth is `schema.prisma`

## Translations

sCenter is available in Portuguese, English and Spanish. Adding a language
only takes creating a folder of JSON files, with no code changes. The steps
are in the [translation guide](docs/TRANSLATING.md). Community languages are
welcome, even incomplete ones.

## License

[MIT](LICENSE), truly open source:

- **You can**: use, modify, redistribute and run it in production, including
  commercially, without asking for permission.
- **The only condition**: keep the copyright notice and the license text in
  the copies.
- **No warranty**: the software is provided "as is".

Contributions are welcome: open an issue or a pull request (see
[CONTRIBUTING](CONTRIBUTING.md)).

---

**Contact:** [silas@tammerik.com](mailto:silas@tammerik.com) · [@silastisilva on X](https://x.com/silastisilva) · [issues on GitHub](https://github.com/silastammerik/scenter/issues)
