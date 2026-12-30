[English](../../README.md) · **Português** · [Español](../es/README.md)

# sCenter

> **Retome o controle de seus servidores.**
>
> Um painel pra toda a frota: CPU, disco e load em tempo real, CVEs cruzadas
> com NVD, CISA KEV, cve.now e advisories das distros, backups auditados e
> alertas que disparam antes do incidente. Módulos opcionais pra cPanel,
> Plesk e DirectAdmin.

[![version](https://img.shields.io/badge/version-2.0.1-blue)](https://github.com/silastammerik/scenter)
[![node](https://img.shields.io/badge/node-22.x-success)](https://nodejs.org)
[![pnpm](https://img.shields.io/badge/pnpm-10.x-orange)](https://pnpm.io)
[![license](https://img.shields.io/badge/license-MIT-green)](#licença)
[![Siga @silastisilva no X](https://img.shields.io/badge/Siga-%40silastisilva-000000?logo=x&logoColor=white)](https://x.com/silastisilva)

**Self-hosted e open source.** Novidades e releases: siga **[@silastisilva no X](https://x.com/silastisilva)**.

![Dashboard do sCenter: servidores, CVEs críticas, alertas e atividade recente](../dashboard.png)

---

## O que é

sCenter é um **monitor de frota Linux** pra SysAdmins e times DevOps, que
você roda **no seu próprio servidor**.

Em vez de te dar mais um feed genérico de CVEs ou mais um dashboard de
uptime, o sCenter **cruza vulnerabilidades com o seu inventário** (kernel,
pacotes, painel) e te avisa **antes do exploit virar incidente**.

Quando o servidor tem cPanel/WHM, Plesk Obsidian ou DirectAdmin, o módulo
correspondente é detectado automaticamente e adiciona inventário de contas,
login com 1 clique, status de backups por conta e checks específicos do
painel — mas **o produto não depende disso**: roda em qualquer distro Linux.

## Como funciona

Um agent em bash roda em cada servidor Linux e manda pro painel, a cada 60s,
o que está acontecendo lá. O painel cruza esses dados com os feeds de
vulnerabilidade (NVD, CISA KEV, cve.now e os advisories de Ubuntu, Debian e
Red Hat) e te mostra o que precisa de atenção:

```mermaid
flowchart LR
    A["Agent bash<br/>(no servidor)"] -->|"metrics + inventário<br/>via HTTPS, a cada 60s"| B["sCenter<br/>(no seu domínio)"]
    C["NVD · CISA KEV · cve.now<br/>distro advisories"] -->|"sync contínuo"| B
    B --> D["Painel web: frota, CVEs,<br/>hardening, backups, terminal"]
```

Na prática, o que o projeto faz por você:

- **Frota em 1 tela** — CPU, RAM, disco, rede e load em tempo real, com
  histórico de 90 dias por servidor
- **CVEs do seu inventário, não do feed genérico** — só aparece
  vulnerabilidade que afeta kernel, pacote ou painel que você realmente tem
  rodando; as do CISA KEV (em exploração ativa) ganham prioridade
- **Alerta antes do incidente** — 13 regras com thresholds editáveis por
  workspace e por servidor, notificação no browser e digest diário
- **Hardening** — ~30 checks por servidor (SSH, SSL, sysctl, fail2ban) com
  correção aplicável pela UI
- **Backups** — visão consolidada de todos os servidores, com alerta se o
  backup falhar por 24h
- **Ação remota auditada** — terminal no navegador, jobs agendados pela UI,
  login 1-clique em WHM/Plesk
- **Painéis de hospedagem** (opcional, autodetectado) — cPanel/WHM, Plesk
  Obsidian e DirectAdmin: inventário de contas, status de backup por conta e
  checks específicos

## Começando — self-hosted

Tudo roda em container (Postgres, Redis, backend e frontend) e fica em
**um domínio só**: painel, API e instalação do agent.

**Pré-requisitos:** um servidor com Docker + Compose e um domínio com HTTPS
(reverse proxy — Caddy, Traefik, nginx ou LB de nuvem — que mande
`X-Forwarded-Proto: https`).

```bash
git clone https://github.com/silastammerik/scenter
cd scenter
cp .env.example .env
# edite: DOMAIN, POSTGRES_PASSWORD, ADMIN_EMAIL, ADMIN_PASSWORD
docker compose -f docker-compose.selfhosted.yml up -d --build
```

Depois é só apontar o domínio pra porta exposta (padrão `80`). Pronto:

- **Admin inicial** é criado no 1º boot a partir de `ADMIN_EMAIL`/
  `ADMIN_PASSWORD` (senha com 12+ caracteres, maiúscula, número e especial).
  Workspace e conta são criados junto. As variáveis só valem no 1º boot
  (tabela de users vazia) — depois disso, são ignoradas.
- **JWT_SECRET**: deixe vazio — o backend gera um forte no 1º boot e
  persiste no volume de dados (mesmo secret em todo restart).
- **Atualizar**: `git pull` + `up -d --build`. O schema do banco é
  re-aplicado sozinho no boot (declarativo, idempotente).
- **Sem paywall**: todas as features ficam liberadas pra todo mundo. Não
  existem planos, limites nem billing.

### Usuários adicionais

- O admin inicial vem do `.env` (acima).
- Os demais usuários criam conta pelo cadastro na landing (senha). O código
  de verificação vai **por email**, então é preciso configurar um provedor de
  email primeiro: tela **Admin → E-mail** (SMTP próprio, mail.baby ou Amazon SES). Sem e-mail configurado, o
  cadastro devolve 503.
- Alternativa: **Google OAuth** (tela **Admin → Login Google**) — usuário
  loga/cria conta direto pelo Google, sem email de verificação.
- Para fechar o cadastro, use `SIGNUP_ENABLED=false` no `.env` e rode
  `up -d` de novo. Quem já tem conta continua entrando.

Variáveis do `.env` completas: veja [`.env.example`](../../.env.example)
(`NVD_API_KEY` e `CVE_NOW_API_KEY` opcionais aceleram/ampliam o sync de CVEs).

## Features

### Detectar
- Recursos a cada 60s: CPU, RAM, disco, network, load (histórico 90 dias com sparklines)
- Probes multi-protocol: HTTP, TCP, DNS, SSL expiry, ICMP — todos via outbound proxy configurável
- Eventos em tempo real via Server-Sent Events (alertas, root logins, backups)
- Inventário completo: OS, kernel, MySQL/MariaDB, MTA, systemd, módulos PHP, IPs, network

### Proteger
- **Monitor de CVEs** com sync contínuo de NVD, CISA KEV, cve.now e advisories das distros (Ubuntu USN, Debian DSA, Red Hat), cruzado com o inventário
- **Auto-apply de CVEs** (opcional): uma política por workspace, por severidade, instala os updates de segurança numa janela diária ou logo após a detecção; a 1ª execução em cada servidor é um dry-run
- ~30 checks de hardening por servidor (SSH, SSL, sysctl, fail2ban) com fixes aplicáveis pela UI
- Backups consolidados em uma única view, com alertas de falha em 24h

### Responder
- 13 regras de alerta com thresholds editáveis por workspace **E** por servidor
- Notificações nativas no browser (dispara E resolve) + digest diário pra críticos antigos
- Shell scheduling via cron na UI com dry-run e audit
- Terminal in-browser + login WHM/Plesk em 1 clique — tudo auditado
- Desinstalação do agent com um comando: `sudo /opt/scenter/agent.sh --uninstall`

### Outros
- Multi-tenant (workspaces isolados por signup, RBAC owner/admin/user)
- 3 idiomas nativos (pt-BR / en / es) com detecção automática; idiomas da
  comunidade são bem-vindos (veja [Traduções](#traduções))
- API v1 com OpenAPI spec + API keys
- **Editor de textos da landing no admin** — overrides por idioma sobre os
  defaults dos JSONs, refletidos na hora (inclusive no HTML server-rendered)
- **Board de roadmap**: usuários logados sugerem e votam em features; um
  admin modera
- **Tickets de suporte** com anexos e notificações por email
- **Email** via SMTP próprio, mail.baby ou Amazon SES (um provedor ativo,
  definido no admin)

### Performance & SEO (landing)
- **SSR leve do hero** — o backend renderiza o hero (LCP) como HTML real a
  partir de `override(banco) ?? default(json)`, pintado antes do JS; React
  hidrata sem flash (boot inline via `window.__LANDING_BOOT__`). Cache em
  Redis, invalidado no save do admin.
- **Code-split** (landing/app via `React.lazy`) + **i18n lazy** (idiomas
  descobertos pelas pastas; `common`, `auth` e `landing` vão no bundle, o
  resto carrega sob demanda): bundle inicial da landing ~64% menor.
- **Fontes self-hosted** (Geist woff2 variable), non-blocking, consistentes
  cross-OS; tema/accent aplicados sincronamente no boot (sem flashes).
- SEO: `<noscript>` com hierarquia textual, JSON-LD (Organization/WebSite/
  SoftwareApplication), canonical + hreflang, og:image PNG, robots.
- **PageSpeed:** Desempenho 100 (desktop) / 99 (mobile), SEO 100/100.

## Tech stack

**Monorepo** — pnpm + Turborepo

| Camada | Stack |
|---|---|
| Backend | Node 22 · Express · Prisma · Postgres · Redis · BullMQ · tsup |
| Frontend | React 19 · Vite · TailwindCSS 4 · TypeScript strict · i18next |
| Tipos | `@repo/types` (workspace package compartilhado) |
| Agent | Bash puro (sem dependências exóticas), funciona em qualquer distro Linux |
| Deploy | Docker Compose (tudo em container; variante de VM: Postgres/Redis no host) |
| Auth | Cookies HttpOnly (access 15min + refresh 7d com rotação de jti) · blacklist/cutoff no Redis · "sair de todos os dispositivos" · auto-logout por inatividade · Google OAuth opcional |
| Email | SMTP (qualquer servidor), mail.baby ou Amazon SES, com templates i18n — usado no cadastro de usuários e alertas |

## Estrutura do repo

```
scenter/
├── apps/
│   ├── backend/         # Express + Prisma + BullMQ
│   │   ├── prisma/      # schema declarativo (db push, sem migration files)
│   │   ├── src/
│   │   │   ├── assets/  # agent.sh, install.sh, uninstall.sh (servidos pela API)
│   │   │   ├── jobs/    # CVE sync, CVE auto-apply, agent offline sweep, purges, scheduled shell
│   │   │   ├── lib/     # core: alerts, CVEs, backups, probes, email, tickets, roadmap, landingHtml (SSR)
│   │   │   ├── routes/  # REST endpoints + /v1 público + /_render/landing (SSR)
│   │   │   └── scripts/ # CVE backfill
│   │   ├── Dockerfile
│   │   └── .env.example
│   └── frontend/        # React + Vite + Tailwind
│       ├── public/      # favicon, robots, logos painel
│       ├── src/
│       │   ├── components/  # ui shared
│       │   ├── features/    # screens decompostos do Dashboard
│       │   ├── locales/     # uma pasta por idioma (pt-BR/, en/, es/), um JSON por namespace
│       │   ├── pages/       # Landing, Dashboard, Login, Signup, InstallApprove
│       │   ├── lib/         # AuthContext, api client, router, helpers de locale
│       │   └── i18n.ts      # setup do i18next (idiomas descobertos pelas pastas)
│       ├── Dockerfile
│       ├── nginx.conf             # variante de VM
│       └── nginx.selfhosted.conf  # self-hosted (proxy /api e /agent pro backend)
├── packages/
│   └── types/           # tipos compartilhados front/back
├── scripts/             # i18n-check.mjs, i18n-new.mjs (pnpm i18n:check / i18n:new)
├── docs/                # traduções pt-BR/ e es/, TRANSLATING.md
├── .env.example                     # self-hosted (docker-compose.selfhosted.yml)
├── docker-compose.yml               # variante de VM (Postgres/Redis no host)
├── docker-compose.selfhosted.yml    # self-hosted (open source)
├── DOCKER.md            # operação em containers
├── LICENSE              # MIT
├── turbo.json
└── package.json
```

## Setup local (dev)

**Pré-requisitos:** Node 22.x, pnpm 10.x, Postgres 16+ e Redis 7+ rodando.

```bash
git clone https://github.com/silastammerik/scenter
cd scenter
pnpm install

cp apps/backend/.env.example apps/backend/.env
cp apps/frontend/.env.example apps/frontend/.env
# (editar DATABASE_URL, REDIS_URL etc. no .env do backend)

# sync do schema no Postgres (declarativo, sem migrations)
pnpm --filter @scenter/backend prisma db push
pnpm --filter @scenter/backend prisma generate

# subir tudo em paralelo
pnpm dev
```

Backend em `:3010` (default do `.env.example`; ajuste com `PORT`), frontend
em `:5174` (Vite faz o proxy de `/api` e `/agent` pro backend).

## Docker

- **Self-hosted**: [docker-compose.selfhosted.yml](../../docker-compose.selfhosted.yml)
  — seção [Começando](#começando--self-hosted).
- **Variante de VM com Postgres/Redis no host**: `docker-compose.yml`,
  ver [DOCKER.md](DOCKER.md).

## Instalação do agent

No servidor Linux que você quer monitorar:

```bash
# self-hosted — seu domínio
curl -fsSL https://SEU-DOMINIO.com/agent/install.sh | sudo bash
```

Sem token. O agent abre um *device-code* de 8 caracteres, mostra a URL de
aprovação, e fica em polling até você confirmar no dashboard
(`/install/XXXX-XXXX`). Padrão **gh CLI**.

### Windows (novo)

O suporte a Windows é novo. O agent é um script PowerShell (sem binário, sem
módulos de terceiros) para Windows Server 2016, 2019, 2022 e 2025 e
Windows 10/11, no Windows PowerShell 5.1 ou no PowerShell 7. Num PowerShell
aberto **como administrador**:

```powershell
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
irm https://SEU-DOMINIO.com/agent/install.ps1 | iex
```

Mesmo fluxo de device-code. O instalador se recusa a rodar sem elevação e só
aceita HTTPS. Ele instala em `C:\Program Files\sCenter`, guarda o token em
`C:\ProgramData\sCenter` (DPAPI, ACL só para SYSTEM e Administradores) e
registra duas tarefas agendadas que rodam como SYSTEM. Para remover, rode
`irm https://SEU-DOMINIO.com/agent/uninstall.ps1 | iex` do mesmo jeito.
Checklist de teste manual (em inglês):
[docs/windows-agent-test-checklist.md](../windows-agent-test-checklist.md).

## Scripts úteis

```bash
pnpm dev                                        # tudo em paralelo
pnpm build                                      # turbo build
pnpm type-check                                 # tsc --noEmit em todos os workspaces
pnpm --filter @scenter/backend prisma studio    # GUI do banco
pnpm --filter @scenter/frontend exec tsc --noEmit  # type-check só do front
```

## Roadmap

- [x] MVP core (recursos, CVEs, hardening, alertas, backups, probes)
- [x] i18n nas 3 línguas (pt-BR / en / es)
- [x] Device-code install flow
- [x] Self-hosted em containers (1 domínio, sem paywall)
- [ ] Imagens de container publicadas (GHCR) + CI
- [ ] Assinatura de agent (ed25519)
- [ ] API v1 pública estável + SDK
- [ ] Mobile push notifications
- [ ] Manifests pra k8s

## Convenções

- **Strings user-facing nunca em hardcode** — usar `t('namespace:key')` via i18next
- **Backend valida tudo no Zod** antes de tocar o Prisma
- **Frontend tipa via `@repo/types`** — nada de tipo duplicado entre front e back
- **Commits em pt-BR** seguindo conventional commits (`feat:`, `fix:`, `chore:`, etc.)
- **Sem migration files do Prisma** — schema declarativo via `db push`, fonte de verdade é o `schema.prisma`

## Traduções

O sCenter está disponível em português, inglês e espanhol. Para adicionar um
idioma, basta criar uma pasta de arquivos JSON, sem mexer em código. O passo a
passo está no [guia de tradução](TRANSLATING.md). Idiomas da comunidade são
bem-vindos, mesmo incompletos.

## Licença

[MIT](../../LICENSE) — open source de verdade:

- **Você pode**: usar, modificar, redistribuir e rodar em produção, inclusive
  comercialmente, sem pedir permissão.
- **Única condição**: manter o aviso de copyright e o texto da licença nas
  cópias.
- **Sem garantia**: o software é fornecido "como está".

Contribuições são bem-vindas: abra uma issue ou um pull request (veja o
[CONTRIBUTING](CONTRIBUTING.md)).

---

**Contato:** [silas@tammerik.com](mailto:silas@tammerik.com) · [@silastisilva no X](https://x.com/silastisilva) · [issues no GitHub](https://github.com/silastammerik/scenter/issues)
