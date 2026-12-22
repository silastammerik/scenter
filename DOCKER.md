**English** · [Português](docs/pt-BR/DOCKER.md) · [Español](docs/es/DOCKER.md)

# Docker: running sCenter (dev/staging)

This is the container setup for **dev/staging on the VM** (the same machine
that runs Cloudflare Tunnel + Postgres + Redis). When we migrate to k8s in the
future, the `Dockerfile` and `docker-compose.yml` remain the source of truth for
the manifests: each `service` here becomes a `Deployment + Service` there.

## Current architecture

```
┌────────────────────── VM ──────────────────────┐
│                                                │
│  ┌─────────────┐         ┌──────────────────┐  │
│  │ Postgres    │◄────────┤ scenter-backend  │  │
│  │ (host)      │         │ (container :3000)│  │
│  └─────────────┘         │                  │  │
│  ┌─────────────┐         │  ↑               │  │
│  │ Redis (host)│◄────────┤  │ host.docker.  │  │
│  └─────────────┘         │  │ internal      │  │
│                          └──────────────────┘  │
│                                  │             │
│  ┌──────────────────┐            │             │
│  │ scenter-frontend │            │             │
│  │ (nginx :80)      │            │             │
│  └──────────────────┘            │             │
│            │                     │             │
│  127.0.0.1:8080            127.0.0.1:3010     │
│            │                     │             │
└────────────┼─────────────────────┼─────────────┘
             │                     │
        ┌────▼─────────────────────▼────┐
        │   Cloudflare Tunnel (token)   │
        └────┬─────────────────────┬────┘
             │                     │
        app.scenter.cloud   api.scenter.cloud
```

Postgres and Redis stay **outside** the containers at this stage: the backend
connects to them via `host.docker.internal:5432` / `host.docker.internal:6379`.
Moving to Postgres/Redis in containers (or managed) comes in a future phase.

## Prerequisites

- Docker Engine ≥ 24
- `docker compose` (plugin v2)
- `apps/backend/.env` filled in (it already exists)

> **⚠️ `JWT_SECRET` is required.** The backend now **fails on boot** if
> `JWT_SECRET` is empty (security: an empty key means anyone can forge a
> login). If your VM still runs without one, generate it before deploying:
>
> ```bash
> # generate and inject into the .env (first time only)
> openssl rand -hex 32
> ```
>
> edit `apps/backend/.env` and set `JWT_SECRET=<the generated value>`.
> Changing the secret invalidates active sessions (everyone signs in again),
> which is expected when it used to be empty. In **self-hosted**
> (`docker-compose.selfhosted.yml`) this is automatic: the compose generates
> the secret and persists it in the data volume.

## Overriding `DATABASE_URL` for the container

The current backend `.env` points to `localhost:5432` (Postgres on the host).
Inside the container, `localhost` is the container ITSELF, so it breaks. The
solution is to create an **`apps/backend/.env.docker`** next to the `.env`, with
only the vars that need to change:

```bash
cp apps/backend/.env.docker.example apps/backend/.env.docker
# Edit it to fill in the Postgres user/password.
```

The compose loads `.env` FIRST, then `.env.docker`: the second one overrides
the repeated keys. `.env.docker` is in `.gitignore` (secrets do not go into the
repo). When you run local dev without containers, this file is ignored and the
original `.env` applies.

> **Attention**: the host Postgres must accept connections from the Docker
> subnet. Edit `/etc/postgresql/16/main/pg_hba.conf` (adjust the version) to
> include:
>
> ```
> host    scenter    scenter    172.17.0.0/16    md5
> ```
>
> and in `postgresql.conf` enable `listen_addresses = '*'` (or at least
> `'localhost,172.17.0.1'`). Restart Postgres.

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

# Run migrations manually (already runs in the entrypoint, but if needed)
docker compose exec backend pnpm prisma migrate deploy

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

…but only once Cloudflare Tunnel knows how to load-balance between two. For
now the ~3s gap does not matter.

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
Upstash) or a StatefulSet in the cluster. For a SaaS product with few
workspaces, managed usually ends up cheaper (zero operations) than running your
own.
