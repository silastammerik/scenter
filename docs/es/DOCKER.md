[English](../../DOCKER.md) · [Português](../pt-BR/DOCKER.md) · **Español**

# Docker: operación de sCenter (dev/staging)

Esta es la configuración de contenedores para **dev/staging en la VM** (la
misma máquina donde corren Cloudflare Tunnel + Postgres + Redis). Cuando
migremos a k8s en el futuro, el `Dockerfile` y el `docker-compose.yml` siguen
sirviendo de fuente de verdad para los manifests: cada `service` de aquí se
convierte en `Deployment + Service` allá.

## Arquitectura actual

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

Postgres y Redis quedan **fuera** de los contenedores en esta fase: el backend
se conecta a ellos vía `host.docker.internal:5432` /
`host.docker.internal:6379`. La migración a Postgres/Redis en contenedor (o
managed) entra en una fase futura.

## Requisitos previos

- Docker Engine ≥ 24
- `docker compose` (plugin v2)
- `apps/backend/.env` completo (ya existe)

> **⚠️ `JWT_SECRET` es obligatorio.** El backend ahora **falla en el boot** si
> `JWT_SECRET` está vacío (seguridad: clave vacía = cualquiera falsifica un
> login). Si tu VM todavía corre sin él, genéralo antes de hacer deploy:
>
> ```bash
> # genera e inyecta en el .env (solo la 1ª vez)
> openssl rand -hex 32
> ```
>
> edita `apps/backend/.env` y completa `JWT_SECRET=<el valor generado>`.
> Cambiar el secret invalida las sesiones activas (todos inician sesión de
> nuevo), lo cual es esperado cuando estaba vacío. En **self-hosted**
> (`docker-compose.selfhosted.yml`) esto es automático: el compose genera el
> secret y lo persiste en el volumen de datos.

## Override de `DATABASE_URL` para el contenedor

El `.env` actual del backend apunta a `localhost:5432` (Postgres en el host).
Dentro del contenedor, `localhost` es el PROPIO contenedor, así que falla. La
solución es crear un **`apps/backend/.env.docker`** al lado del `.env`, solo
con las vars que necesitan cambiar:

```bash
cp apps/backend/.env.docker.example apps/backend/.env.docker
# Edítalo para completar usuario/contraseña de Postgres.
```

El compose carga `.env` PRIMERO y después `.env.docker`: el segundo
sobrescribe las keys repetidas. `.env.docker` está en el `.gitignore` (los
secretos no entran al repo). Cuando corras dev local sin contenedor, ese
archivo se ignora y vale el `.env` original.

> **Atención**: el Postgres del host tiene que aceptar conexiones de la subnet
> de Docker. Edita `/etc/postgresql/16/main/pg_hba.conf` (ajusta la versión)
> para incluir:
>
> ```
> host    scenter    scenter    172.17.0.0/16    md5
> ```
>
> y en `postgresql.conf` activa `listen_addresses = '*'` (o al menos
> `'localhost,172.17.0.1'`). Reinicia Postgres.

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

# Correr migrations manualmente (ya corre en el entrypoint, pero por si hace falta)
docker compose exec backend pnpm prisma migrate deploy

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

…pero solo cuando Cloudflare Tunnel sepa balancear carga entre dos. Por ahora
los ~3s de gap no importan.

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
Upstash) o StatefulSet en el cluster. Para un producto SaaS con pocos
workspaces, managed suele salir más barato (operación cero) que correr el
propio.
