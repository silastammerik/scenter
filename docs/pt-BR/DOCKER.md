[English](../../DOCKER.md) · **Português** · [Español](../es/DOCKER.md)

# Docker — operação do sCenter (dev/staging)

Esta é a configuração de containers pra **dev/staging na VM** (mesma máquina onde
rodam Cloudflare Tunnel + Postgres + Redis). Quando migrar pra k8s no futuro, o
`Dockerfile` e a `docker-compose.yml` continuam servindo de fonte de verdade pros
manifests — cada `service` aqui vira `Deployment + Service` lá.

## Arquitetura atual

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

Postgres e Redis ficam **fora** dos containers nessa fase. O backend é um
container, mas roda com `network_mode: host`: ele compartilha a rede do host,
então alcança os dois em `localhost:5432` / `localhost:6379` e escuta direto
na porta **3010** do host (`PORT` no `apps/backend/.env`; o healthcheck do
compose espera 3010 e, sem `PORT`, o processo cai no padrão 3000). Ele escuta
em todas as interfaces do host, então mantenha a 3010 fechada no firewall.

O frontend (nginx) é um container comum em bridge, publicado em
`127.0.0.1:8080`. Ele alcança o backend por `host.docker.internal:3010` pra
servir a landing renderizada no servidor. A migração pra Postgres/Redis em
container (ou managed) entra numa fase futura.

## Pré-requisitos

- Docker Engine ≥ 24
- `docker compose` (plugin v2)
- `apps/backend/.env` preenchido (parta do `apps/backend/.env.example`, que
  já traz `PORT=3010`)

> **⚠️ `JWT_SECRET` é obrigatório.** O backend se recusa a subir quando
> `JWT_SECRET` está vazio: registra um erro fatal e encerra, porque uma chave
> vazia permitiria a qualquer um forjar um login. Gere um:
>
> ```bash
> openssl rand -hex 32
> ```
>
> e preencha `JWT_SECRET=<o valor gerado>` no `apps/backend/.env`.
> Trocar o secret invalida as sessões ativas (todos logam de novo).
> No **self-hosted** (`docker-compose.selfhosted.yml`) isso é automático: o
> compose gera o secret e persiste no volume de dados.

## Conexão com o banco e o Redis

Como o backend compartilha a rede do host, `localhost` dentro do container é
o próprio host. O `DATABASE_URL` e o `REDIS_URL` do `apps/backend/.env`
(apontando pra `localhost:5432` e `localhost:6379`) funcionam sem alteração,
e o compose carrega só esse arquivo.

Não é preciso criar um override `apps/backend/.env.docker` nem mexer em
`pg_hba.conf` ou `listen_addresses`: Postgres e Redis podem continuar
escutando só em `127.0.0.1`. O arquivo `apps/backend/.env.docker.example` vem
da configuração anterior, com rede bridge, e não é lido pelo compose atual.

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

…mas só quando o Cloudflare Tunnel souber load-balancear entre dois (e, com
`network_mode: host`, dois backends não podem dividir a porta 3010). Por ora
os ~3s de gap não importam.

## Atualizações do schema do banco

Não existem migration files do Prisma: `apps/backend/prisma/` tem só o
`schema.prisma`, e o schema é aplicado com `prisma db push`. O container do
backend **não** mexe no schema no boot, ele só sobe o servidor.

- **Self-hosted** (`docker-compose.selfhosted.yml`): o serviço one-shot
  `db-init` roda `prisma db push` a cada `up`, antes do backend subir. Não há
  nada pra rodar na mão.
- **Este compose** (`docker-compose.yml`): nada aplica o schema por você.
  Quando uma atualização muda o `schema.prisma`, aplique antes de reiniciar o
  backend:

```bash
git pull
pnpm install
# lê o DATABASE_URL do apps/backend/.env
pnpm --filter @scenter/backend exec prisma db push
docker compose up -d --build backend frontend
```

A imagem de runtime não traz o CLI do Prisma (é dependência de dev), então
`docker compose exec backend` não consegue rodá-lo. Se o host não tem
Node/pnpm, use o estágio `builder` do mesmo Dockerfile:

```bash
docker build --target builder -t scenter/backend:builder -f apps/backend/Dockerfile .
docker run --rm --network host \
  -e DATABASE_URL="postgresql://USUARIO:SENHA@localhost:5432/scenter" \
  scenter/backend:builder \
  sh -c 'cd apps/backend && pnpm exec prisma db push --skip-generate'
```

O `db push` para quando uma mudança apagaria dados. Revise a mudança antes de
rodar de novo com `--accept-data-loss`.

### Atualizando de uma versão que tinha billing

O módulo de billing foi removido, e as tabelas dele (`Plan`, `PlanPrice`, `Addon`,
`WorkspaceSubscription`, `ServerAddon`, `Invoice`, `BillingSettings`,
`BillingGatewayCall`, `BillingWebhookEvent`) e as colunas
`Workspace.plan` e `Workspace.serverLimit` deixam de existir. Como algumas
têm linhas, o `db push` sozinho para com aviso de perda de dados. Rode antes
o script de limpeza (idempotente, só mexe nessas tabelas e colunas):

```bash
pnpm --filter @scenter/backend exec prisma db execute \
  --file prisma/drop-billing.sql --schema prisma/schema.prisma
pnpm --filter @scenter/backend exec prisma db push
```

O compose self-hosted já roda isso no `db-init`. Faça backup do banco antes
se quiser guardar as faturas antigas.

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
StatefulSet no cluster. Pra uma instalação com poucos workspaces, managed
costuma sair mais barato (operação zero) que rodar o próprio.
