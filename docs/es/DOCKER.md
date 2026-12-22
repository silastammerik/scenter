[English](../../DOCKER.md) · [Português](../pt-BR/DOCKER.md) · **Español**

# Docker: operación de sCenter (dev/staging)

Esta es la configuración de contenedores para **dev/staging en la VM** (la
misma máquina donde corren Cloudflare Tunnel + Postgres + Redis). Cuando
migremos a k8s en el futuro, el `Dockerfile` y el `docker-compose.yml` siguen
sirviendo de fuente de verdad para los manifests: cada `service` de aquí se
convierte en `Deployment + Service` allá.

## Arquitectura actual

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

Postgres y Redis quedan **fuera** de los contenedores en esta fase. El backend
es un contenedor, pero corre con `network_mode: host`: comparte la red del
host, así que llega a ellos en `localhost:5432` / `localhost:6379` y escucha
directamente en el puerto **3010** del host (`PORT` en `apps/backend/.env`;
el healthcheck del compose espera 3010 y, sin `PORT`, el proceso usa 3000 por
defecto). Escucha en todas las interfaces del host, así que mantén el 3010
cerrado en el firewall.

El frontend (nginx) es un contenedor común en bridge, publicado en
`127.0.0.1:8080`. Llega al backend por `host.docker.internal:3010` para
servir la landing renderizada en el servidor. La migración a Postgres/Redis
en contenedor (o managed) entra en una fase futura.

## Requisitos previos

- Docker Engine ≥ 24
- `docker compose` (plugin v2)
- `apps/backend/.env` completo (parte de `apps/backend/.env.example`, que ya
  trae `PORT=3010`)

> **⚠️ `JWT_SECRET` es obligatorio.** El backend se niega a iniciar cuando
> `JWT_SECRET` está vacío: registra un error fatal y termina, porque una
> clave vacía le permitiría a cualquiera falsificar un login. Genera uno:
>
> ```bash
> openssl rand -hex 32
> ```
>
> y completa `JWT_SECRET=<el valor generado>` en `apps/backend/.env`.
> Cambiar el secret invalida las sesiones activas (todos inician sesión de
> nuevo). En **self-hosted** (`docker-compose.selfhosted.yml`) esto es
> automático: el compose genera el secret y lo persiste en el volumen de
> datos.

## Conexión con la base de datos y Redis

Como el backend comparte la red del host, `localhost` dentro del contenedor
es el propio host. El `DATABASE_URL` y el `REDIS_URL` de `apps/backend/.env`
(que apuntan a `localhost:5432` y `localhost:6379`) funcionan sin cambios, y
el compose carga solo ese archivo.

No hace falta crear un override `apps/backend/.env.docker` ni tocar
`pg_hba.conf` o `listen_addresses`: Postgres y Redis pueden seguir escuchando
solo en `127.0.0.1`. El archivo `apps/backend/.env.docker.example` viene de
la configuración anterior, con red bridge, y el compose actual no lo lee.

## Comandos básicos

```bash
# Levantar todo (build + start en background)
docker compose up -d --build

# Logs en vivo (solo backend)
docker compose logs -f backend

# Logs en vivo (todo)
docker compose logs -f

# Status + health
docker compose ps

# Restart de un solo servicio (después de git pull)
docker compose up -d --build backend

# Detener todo (los contenedores quedan, se pueden volver a iniciar)
docker compose stop

# Bajar todo (borra los contenedores, no toca los volúmenes)
docker compose down

# Shell dentro del backend para debug
docker compose exec backend sh
```

## Deploy de cambios

```bash
git pull
docker compose up -d --build backend frontend
# ~1-2 min de build, ~3s de switch (down del viejo + up del nuevo)
```

Si quieres zero-downtime en el futuro, cámbialo por:

```bash
docker compose up -d --build --no-deps --scale backend=2 backend
# warm-up del nuevo contenedor
docker compose up -d --no-deps --scale backend=1 backend
```

…pero solo cuando Cloudflare Tunnel sepa balancear carga entre dos (y, con
`network_mode: host`, dos backends no pueden compartir el puerto 3010). Por
ahora los ~3s de gap no importan.

## Actualizaciones del schema de la base de datos

No existen migration files de Prisma: `apps/backend/prisma/` solo tiene
`schema.prisma`, y el schema se aplica con `prisma db push`. El contenedor del
backend **no** toca el schema en el boot, solo inicia el servidor.

- **Self-hosted** (`docker-compose.selfhosted.yml`): el servicio one-shot
  `db-init` corre `prisma db push` en cada `up`, antes de que inicie el
  backend. No hay nada que correr a mano.
- **Este compose** (`docker-compose.yml`): nada aplica el schema por ti.
  Cuando una actualización cambia `schema.prisma`, aplícalo antes de
  reiniciar el backend:

```bash
git pull
pnpm install
# lee el DATABASE_URL de apps/backend/.env
pnpm --filter @scenter/backend exec prisma db push
docker compose up -d --build backend frontend
```

La imagen de runtime no incluye el CLI de Prisma (es una dependencia de dev),
así que `docker compose exec backend` no puede correrlo. Si el host no tiene
Node/pnpm, usa la etapa `builder` del mismo Dockerfile:

```bash
docker build --target builder -t scenter/backend:builder -f apps/backend/Dockerfile .
docker run --rm --network host \
  -e DATABASE_URL="postgresql://USUARIO:CONTRASEÑA@localhost:5432/scenter" \
  scenter/backend:builder \
  sh -c 'cd apps/backend && pnpm exec prisma db push --skip-generate'
```

`db push` se detiene cuando un cambio borraría datos. Revisa el cambio antes
de volver a correrlo con `--accept-data-loss`.

### Actualizar desde una versión que tenía billing

El módulo de billing fue eliminado, y sus tablas (`Plan`, `PlanPrice`, `Addon`,
`WorkspaceSubscription`, `ServerAddon`, `Invoice`, `BillingSettings`,
`BillingGatewayCall`, `BillingWebhookEvent`) y las columnas
`Workspace.plan` y `Workspace.serverLimit` dejan de existir. Como algunas
tienen filas, `db push` por sí solo se detiene con un aviso de pérdida de
datos. Corre antes el script de limpieza (idempotente, solo toca esas tablas
y columnas):

```bash
pnpm --filter @scenter/backend exec prisma db execute \
  --file prisma/drop-billing.sql --schema prisma/schema.prisma
pnpm --filter @scenter/backend exec prisma db push
```

El compose self-hosted ya lo corre en `db-init`. Haz un backup de la base
antes si quieres conservar las facturas antiguas.

## Próximo paso: k8s

Cuando llegue el momento de migrar, la conversión es mecánica:

| docker-compose         | k8s                                 |
| ---------------------- | ----------------------------------- |
| `service.backend`      | `Deployment` + `Service` + `Ingress`|
| `env_file`             | `Secret` + `envFrom`                |
| `extra_hosts`          | `Service` interno (base de datos en pod) o `ExternalName Service` (managed) |
| `healthcheck`          | `livenessProbe` + `readinessProbe`  |
| `restart: unless-stopped` | ya es el default del `Deployment` |
| `ports`                | `Service.ClusterIP` + `Ingress`     |
| `build`                | CI/CD haciendo push a un registry   |

Postgres y Redis se deciden en ese momento: managed (Cloud SQL/ElastiCache/
Upstash) o StatefulSet en el cluster. Para una instalación con pocos
workspaces, managed suele salir más barato (operación cero) que correr el
propio.
