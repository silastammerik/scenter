[English](../../DOCKER.md) · **Português** · [Español](../es/DOCKER.md)

# Docker — operação do sCenter (dev/staging)

Esta é a configuração de containers pra **dev/staging na VM** (mesma máquina onde
rodam Cloudflare Tunnel + Postgres + Redis). Quando migrar pra k8s no futuro, o
`Dockerfile` e a `docker-compose.yml` continuam servindo de fonte de verdade pros
manifests — cada `service` aqui vira `Deployment + Service` lá.

## Arquitetura atual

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

Postgres e Redis ficam **fora** dos containers nessa fase — o backend conecta
neles via `host.docker.internal:5432` / `host.docker.internal:6379`. Migração pra
Postgres/Redis em container (ou managed) entra numa fase futura.

## Pré-requisitos

- Docker Engine ≥ 24
- `docker compose` (plugin v2)
- `apps/backend/.env` preenchido (já existe)

> **⚠️ `JWT_SECRET` é obrigatório.** O backend agora **falha no boot** se
> `JWT_SECRET` estiver vazio (segurança: chave vazia = qualquer um forja
> login). Se a sua VM ainda roda sem, gere antes de deployar:
>
> ```bash
> # gera e injeta no .env (apenas na 1ª vez)
> openssl rand -hex 32
> ```
>
> edite `apps/backend/.env` e preencha `JWT_SECRET=<o valor gerado>`.
> Trocar o secret invalida as sessões ativas (todos logam de novo) — esperado
> quando ele era vazio. No **self-hosted** (`docker-compose.selfhosted.yml`)
> isso é automático: o compose gera e persiste o secret no volume de dados.

## Override de `DATABASE_URL` para container

O `.env` do backend atual aponta pra `localhost:5432` (Postgres no host). Dentro
do container, `localhost` é o PRÓPRIO container — quebra. A solução é criar um
**`apps/backend/.env.docker`** ao lado do `.env`, com só as vars que precisam
mudar:

```bash
cp apps/backend/.env.docker.example apps/backend/.env.docker
# Edita pra preencher usuário/senha do Postgres.
```

O compose carrega `.env` PRIMEIRO, depois `.env.docker` — o segundo sobrescreve
as keys repetidas. `.env.docker` está no `.gitignore` (segredos não entram no
repo). Quando rodar dev local sem container, esse arquivo é ignorado e o
`.env` original vale.

> **Atenção** — o Postgres do host precisa aceitar conexões da subnet do Docker.
> Edite `/etc/postgresql/16/main/pg_hba.conf` (ajuste versão) pra incluir:
>
> ```
> host    scenter    scenter    172.17.0.0/16    md5
> ```
>
> e em `postgresql.conf` ative `listen_addresses = '*'` (ou pelo menos
> `'localhost,172.17.0.1'`). Restart Postgres.

## Comandos básicos

```bash
# Subir tudo (build + start em background)
docker compose up -d --build

# Logs ao vivo (apenas backend)
docker compose logs -f backend

# Logs ao vivo (tudo)
docker compose logs -f

# Status + health
docker compose ps

# Restart de um serviço só (depois de git pull)
docker compose up -d --build backend

# Parar tudo (containers ficam, podem ser religados)
docker compose stop

# Derrubar tudo (apaga containers — não toca volumes)
docker compose down

# Rodar migrations manualmente (já roda no entrypoint, mas se precisar)
docker compose exec backend pnpm prisma migrate deploy

# Shell dentro do backend pra debug
docker compose exec backend sh
```

## Deploy de mudanças

```bash
git pull
docker compose up -d --build backend frontend
# ~1-2 min de build, ~3s de switch (down velho + up novo)
```

Se quiser zero-downtime no futuro, troca por:

```bash
docker compose up -d --build --no-deps --scale backend=2 backend
# warm-up do novo container
docker compose up -d --no-deps --scale backend=1 backend
```

…mas só quando o Cloudflare Tunnel souber load-balancear entre dois. Por ora os
~3s de gap não importam.

## Próximo passo — k8s

Quando bater o momento de migrar, a conversão é mecânica:

| docker-compose         | k8s                                 |
| ---------------------- | ----------------------------------- |
| `service.backend`      | `Deployment` + `Service` + `Ingress`|
| `env_file`             | `Secret` + `envFrom`                |
| `extra_hosts`          | `Service` interno (banco em pod) ou `ExternalName Service` (managed) |
| `healthcheck`          | `livenessProbe` + `readinessProbe`  |
| `restart: unless-stopped` | já é o default do `Deployment`   |
| `ports`                | `Service.ClusterIP` + `Ingress`     |
| `build`                | CI/CD pushando pra registry         |

Postgres e Redis decidem na hora: managed (Cloud SQL/ElastiCache/Upstash) ou
StatefulSet no cluster. Pra um produto SaaS com poucos workspaces, managed
costuma sair mais barato (operação zero) que rodar o próprio.
