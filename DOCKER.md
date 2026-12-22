**English** · [Português](docs/pt-BR/DOCKER.md) · [Español](docs/es/DOCKER.md)

# Docker: running sCenter (dev/staging)

This is the container setup for **dev/staging on the VM** (the same machine
that runs Cloudflare Tunnel + Postgres + Redis). When we migrate to k8s in the
future, the `Dockerfile` and `docker-compose.yml` remain the source of truth for
the manifests: each `service` here becomes a `Deployment + Service` there.

## Current architecture

```
┌──────────────────────── VM ────────────────────────┐
│                                                    │
│  ┌──────────────┐       ┌───────────────────────┐  │
│  │ Postgres     │◄──────┤ scenter-backend       │  │
│  │ (host :5432) │       │ (container,           │  │
│  └──────────────┘       │  network_mode: host)  │  │
│  ┌──────────────┐       │                       │  │
│  │ Redis        │◄──────┤ localhost:3010        │  │
│  │ (host :6379) │       └──────▲─────────┬──────┘  │
│  └──────────────┘              │         │         │
│  ┌──────────────────┐          │         │         │
│  │ scenter-frontend ├──────────┘         │         │
│  │ (nginx :80)      │ host.docker.       │         │
│  └─────────┬────────┘ internal:3010      │         │
│            │                             │         │
│     127.0.0.1:8080                  host :3010     │
│            │                             │         │
└────────────┼─────────────────────────────┼─────────┘
             │                             │
        ┌────▼─────────────────────────────▼────┐
        │       Cloudflare Tunnel (token)       │
        └────┬─────────────────────────────┬────┘
             │                             │
     app.your-domain.com          api.your-domain.com
```

Postgres and Redis stay **outside** the containers at this stage. The backend
is a container, but it runs with `network_mode: host`: it shares the host
network, so it reaches them at `localhost:5432` / `localhost:6379` and listens
directly on host port **3010** (`PORT` in `apps/backend/.env`; the compose
healthcheck expects 3010, and without `PORT` the process falls back to 3000).
It binds to every host interface, so keep 3010 closed in the firewall.

The frontend (nginx) is a regular bridge container published on
`127.0.0.1:8080`. It reaches the backend through `host.docker.internal:3010`
to serve the server-rendered landing page. Moving to Postgres/Redis in
containers (or managed) comes in a future phase.

## Prerequisites

- Docker Engine ≥ 24
- `docker compose` (plugin v2)
- `apps/backend/.env` filled in (start from `apps/backend/.env.example`,
  which already sets `PORT=3010`)

> **⚠️ `JWT_SECRET` is required.** The backend refuses to start when
> `JWT_SECRET` is empty: it logs a fatal error and exits, because an empty
> key would let anyone forge a login. Generate one:
>
> ```bash
> openssl rand -hex 32
> ```
>
> and set `JWT_SECRET=<the generated value>` in `apps/backend/.env`.
> Changing the secret invalidates active sessions (everyone signs in again).
> In **self-hosted** (`docker-compose.selfhosted.yml`) this is automatic: the
> compose generates the secret and persists it in the data volume.

## Database and Redis connection

Because the backend shares the host network, `localhost` inside the container
is the host itself. The `DATABASE_URL` and `REDIS_URL` from
`apps/backend/.env` (pointing to `localhost:5432` and `localhost:6379`) work
unchanged, and the compose loads only that file.

There is no need for an `apps/backend/.env.docker` override, nor for changes
to `pg_hba.conf` or `listen_addresses`: Postgres and Redis can keep listening
on `127.0.0.1` only. The `apps/backend/.env.docker.example` file comes from
the earlier bridge-network setup and is not read by the current compose.

## Basic commands

```bash
# Start everything (build + start in the background)
docker compose up -d --build

# Live logs (backend only)
docker compose logs -f backend

# Live logs (everything)
docker compose logs -f

# Status + health
docker compose ps

# Restart a single service (after git pull)
docker compose up -d --build backend

# Stop everything (containers stay, can be started again)
docker compose stop

# Tear everything down (removes containers, does not touch volumes)
docker compose down

# Shell inside the backend for debugging
docker compose exec backend sh
```

## Deploying changes

```bash
git pull
docker compose up -d --build backend frontend
# ~1-2 min of build, ~3s of switch (old down + new up)
```

If you want zero-downtime in the future, replace it with:

```bash
docker compose up -d --build --no-deps --scale backend=2 backend
# warm-up of the new container
docker compose up -d --no-deps --scale backend=1 backend
```

…but only once Cloudflare Tunnel knows how to load-balance between two (and
with `network_mode: host` two backends cannot share port 3010). For now the
~3s gap does not matter.

## Database schema updates

There are no Prisma migration files: `apps/backend/prisma/` holds only
`schema.prisma`, and the schema is applied with `prisma db push`. The backend
container does **not** touch the schema on boot, it only starts the server.

- **Self-hosted** (`docker-compose.selfhosted.yml`): the one-shot `db-init`
  service runs `prisma db push` on every `up`, before the backend starts.
  Nothing to run by hand.
- **This compose** (`docker-compose.yml`): nothing applies the schema for
  you. When an update changes `schema.prisma`, apply it before restarting the
  backend:

```bash
git pull
pnpm install
# reads DATABASE_URL from apps/backend/.env
pnpm --filter @scenter/backend exec prisma db push
docker compose up -d --build backend frontend
```

The runtime image does not ship the Prisma CLI (it is a dev dependency), so
`docker compose exec backend` cannot run it. If the host has no Node/pnpm,
use the `builder` stage of the same Dockerfile:

```bash
docker build --target builder -t scenter/backend:builder -f apps/backend/Dockerfile .
docker run --rm --network host \
  -e DATABASE_URL="postgresql://USER:PASSWORD@localhost:5432/scenter" \
  scenter/backend:builder \
  sh -c 'cd apps/backend && pnpm exec prisma db push --skip-generate'
```

`db push` stops when a change would drop data. Review the change before
re-running it with `--accept-data-loss`.

### Upgrading from a version that had billing

The billing module was removed, and its tables (`Plan`, `PlanPrice`, `Addon`,
`WorkspaceSubscription`, `ServerAddon`, `Invoice`, `BillingSettings`,
`BillingGatewayCall`, `BillingWebhookEvent`) and the `Workspace.plan` and
`Workspace.serverLimit` columns go away. Because some of them have rows,
`db push` alone stops with a data loss warning. Run the cleanup script first
(it is idempotent and only touches those tables and columns):

```bash
pnpm --filter @scenter/backend exec prisma db execute \
  --file prisma/drop-billing.sql --schema prisma/schema.prisma
pnpm --filter @scenter/backend exec prisma db push
```

The self-hosted compose already runs it in `db-init`. Back up the database
first if you want to keep the old invoices.

## Next step: k8s

When the time comes to migrate, the conversion is mechanical:

| docker-compose         | k8s                                 |
| ---------------------- | ----------------------------------- |
| `service.backend`      | `Deployment` + `Service` + `Ingress`|
| `env_file`             | `Secret` + `envFrom`                |
| `extra_hosts`          | internal `Service` (database in a pod) or `ExternalName Service` (managed) |
| `healthcheck`          | `livenessProbe` + `readinessProbe`  |
| `restart: unless-stopped` | already the `Deployment` default |
| `ports`                | `Service.ClusterIP` + `Ingress`     |
| `build`                | CI/CD pushing to a registry         |

Postgres and Redis get decided at that point: managed (Cloud SQL/ElastiCache/
Upstash) or a StatefulSet in the cluster. For an installation with few
workspaces, managed usually ends up cheaper (zero operations) than running your
own.
