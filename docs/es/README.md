[English](../../README.md) · [Português](../pt-BR/README.md) · **Español**

# sCenter

> **Retoma el control de tus servidores.**
>
> Un panel para toda la flota: CPU, disco y load en tiempo real, CVEs
> cruzadas con NVD, CISA KEV, cve.now y advisories de las distros, backups
> auditados y alertas que se disparan antes del incidente. Módulos
> opcionales para cPanel, Plesk y DirectAdmin.

[![version](https://img.shields.io/badge/version-2.0.1-blue)](https://github.com/silastammerik/scenter)
[![node](https://img.shields.io/badge/node-22.x-success)](https://nodejs.org)
[![pnpm](https://img.shields.io/badge/pnpm-10.x-orange)](https://pnpm.io)
[![license](https://img.shields.io/badge/license-MIT-green)](#licencia)
[![Sigue a @silastisilva en X](https://img.shields.io/badge/Sigue-%40silastisilva-000000?logo=x&logoColor=white)](https://x.com/silastisilva)

**Self-hosted y open source.** Novedades y releases: sigue a **[@silastisilva en X](https://x.com/silastisilva)**.

![Dashboard de sCenter: servidores, CVEs críticas, alertas y actividad reciente](../dashboard.png)

---

## Qué es

sCenter es un **monitor de flota Linux** para SysAdmins y equipos DevOps,
que ejecutas **en tu propio servidor**.

En lugar de darte un feed genérico más de CVEs o un dashboard más de
uptime, sCenter **cruza las vulnerabilidades con tu inventario** (kernel,
paquetes, panel) y te avisa **antes de que el exploit se convierta en
incidente**.

Cuando el servidor tiene cPanel/WHM, Plesk Obsidian o DirectAdmin, el módulo
correspondiente se detecta automáticamente y agrega inventario de cuentas,
login con 1 clic, estado de backups por cuenta y checks específicos del
panel. Pero **el producto no depende de eso**: funciona en cualquier distro
Linux.

## Cómo funciona

Un agent en bash corre en cada servidor Linux y le envía al panel, cada 60s,
lo que está pasando ahí. El panel cruza esos datos con los feeds de
vulnerabilidades (NVD, CISA KEV, cve.now y los advisories de Ubuntu, Debian y
Red Hat) y te muestra lo que necesita atención:

```mermaid
flowchart LR
    A["Agent bash<br/>(en el servidor)"] -->|"metrics + inventario<br/>vía HTTPS, cada 60s"| B["sCenter<br/>(en tu dominio)"]
    C["NVD · CISA KEV · cve.now<br/>distro advisories"] -->|"sync continuo"| B
    B --> D["Panel web: flota, CVEs,<br/>hardening, backups, terminal"]
```

En la práctica, esto es lo que el proyecto hace por ti:

- **La flota en 1 pantalla**: CPU, RAM, disco, red y load en tiempo real,
  con historial de 90 días por servidor
- **CVEs de tu inventario, no del feed genérico**: solo aparece la
  vulnerabilidad que afecta a un kernel, paquete o panel que realmente
  tienes corriendo; las de CISA KEV (en explotación activa) tienen prioridad
- **Alerta antes del incidente**: 13 reglas con thresholds editables por
  workspace y por servidor, notificación en el navegador y digest diario
- **Hardening**: ~30 checks por servidor (SSH, SSL, sysctl, fail2ban) con
  corrección aplicable desde la UI
- **Backups**: vista consolidada de todos los servidores, con alerta si el
  backup falla durante 24h
- **Acción remota auditada**: terminal en el navegador, jobs programados
  desde la UI, login con 1 clic en WHM/Plesk
- **Paneles de hosting** (opcional, autodetectado): cPanel/WHM, Plesk
  Obsidian y DirectAdmin: inventario de cuentas, estado de backup por cuenta
  y checks específicos

## Primeros pasos: self-hosted

Todo corre en contenedores (Postgres, Redis, backend y frontend) y queda en
**un solo dominio**: panel, API e instalación del agent.

**Requisitos previos:** un servidor con Docker + Compose y un dominio con
HTTPS (un reverse proxy como Caddy, Traefik, nginx o un LB de nube que envíe
`X-Forwarded-Proto: https`).

```bash
git clone https://github.com/silastammerik/scenter
cd scenter
cp .env.example .env
# edita: DOMAIN, POSTGRES_PASSWORD, ADMIN_EMAIL, ADMIN_PASSWORD
docker compose -f docker-compose.selfhosted.yml up -d --build
```

Después solo apunta el dominio al puerto expuesto (por defecto `80`). Listo:

- **El admin inicial** se crea en el 1er boot a partir de `ADMIN_EMAIL`/
  `ADMIN_PASSWORD` (contraseña con 12+ caracteres, mayúscula, número y
  carácter especial). El workspace y la cuenta se crean junto con él. Las
  variables solo valen en el 1er boot (tabla de users vacía). Después de
  eso, se ignoran.
- **JWT_SECRET**: déjalo vacío. El backend genera uno fuerte en el 1er boot
  y lo persiste en el volumen de datos (mismo secret en cada restart).
- **Actualizar**: `git pull` + `up -d --build`. El schema de la base de
  datos se vuelve a aplicar solo en el boot (declarativo, idempotente).
- **Sin paywall**: todas las features quedan habilitadas para todos. No
  existen planes, límites ni billing.

### Usuarios adicionales

- El admin inicial viene del `.env` (arriba).
- Los demás usuarios crean su cuenta con el registro de la landing
  (contraseña). El código de verificación llega **por email**, así que
  primero hay que configurar un proveedor de email: pantalla
  **Admin → E-mail** (SMTP propio, mail.baby o Amazon SES). Sin email
  configurado, el registro devuelve 503.
- Alternativa: **Google OAuth** (pantalla **Admin → Login Google**). El
  usuario inicia sesión o crea su cuenta directo con Google, sin email de
  verificación.
- Para cerrar el registro, usa `SIGNUP_ENABLED=false` en el `.env` y ejecuta
  `up -d` de nuevo. Quien ya tiene cuenta sigue entrando.

Variables completas del `.env`: consulta [`.env.example`](../../.env.example)
(`NVD_API_KEY` y `CVE_NOW_API_KEY`, opcionales, aceleran y amplían el sync de
CVEs).

## Features

### Detectar
- Recursos cada 60s: CPU, RAM, disco, network, load (historial de 90 días con sparklines)
- Probes multiprotocolo: HTTP, TCP, DNS, SSL expiry, ICMP, todos a través de un outbound proxy configurable
- Eventos en tiempo real vía Server-Sent Events (alertas, root logins, backups)
- Inventario completo: OS, kernel, MySQL/MariaDB, MTA, systemd, módulos PHP, IPs, network

### Proteger
- **Monitor de CVEs** con sync continuo de NVD, CISA KEV, cve.now y advisories de las distros (Ubuntu USN, Debian DSA, Red Hat), cruzado con el inventario
- **Auto-apply de CVEs** (opcional): una política por workspace, por severidad, instala los updates de seguridad en una ventana diaria o justo después de la detección; la 1ª ejecución en cada servidor es un dry-run
- ~30 checks de hardening por servidor (SSH, SSL, sysctl, fail2ban) con fixes aplicables desde la UI
- Backups consolidados en una sola vista, con alertas de falla en 24h

### Responder
- 13 reglas de alerta con thresholds editables por workspace **Y** por servidor
- Notificaciones nativas en el navegador (al dispararse Y al resolverse) + digest diario para críticos antiguos
- Shell scheduling vía cron en la UI con dry-run y audit
- Terminal in-browser + login WHM/Plesk con 1 clic, todo auditado
- Desinstalación del agent con un comando: `sudo /opt/scenter/agent.sh --uninstall`

### Otros
- Multi-tenant (workspaces aislados por signup, RBAC owner/admin/user)
- 3 idiomas nativos (pt-BR / en / es) con detección automática; los idiomas
  de la comunidad son bienvenidos (consulta [Traducciones](#traducciones))
- API v1 con OpenAPI spec + API keys
- **Editor de textos de la landing en el admin**: overrides por idioma sobre
  los defaults de los JSON, reflejados al instante (incluso en el HTML
  server-rendered)
- **Board de roadmap**: los usuarios con sesión iniciada sugieren y votan
  features; un admin modera
- **Tickets de soporte** con adjuntos y notificaciones por email
- **Email** vía SMTP propio, mail.baby o Amazon SES (un proveedor activo,
  definido en el admin)

### Performance & SEO (landing)
- **SSR liviano del hero**: el backend renderiza el hero (LCP) como HTML
  real a partir de `override(base de datos) ?? default(json)`, pintado antes
  del JS; React hidrata sin flash (boot inline vía
  `window.__LANDING_BOOT__`). Caché en Redis, invalidado al guardar en el
  admin.
- **Code-split** (landing/app vía `React.lazy`) + **i18n lazy** (idiomas
  descubiertos por carpeta; `common`, `auth` y `landing` van en el bundle, el
  resto se carga bajo demanda): bundle inicial de la landing ~64% más pequeño.
- **Fuentes self-hosted** (Geist woff2 variable), non-blocking, consistentes
  cross-OS; tema/accent aplicados de forma síncrona en el boot (sin flashes).
- SEO: `<noscript>` con jerarquía textual, JSON-LD (Organization/WebSite/
  SoftwareApplication), canonical + hreflang, og:image PNG, robots.
- **PageSpeed:** Rendimiento 100 (desktop) / 99 (mobile), SEO 100/100.

## Tech stack

**Monorepo**: pnpm + Turborepo

| Capa | Stack |
|---|---|
| Backend | Node 22 · Express · Prisma · Postgres · Redis · BullMQ · tsup |
| Frontend | React 19 · Vite · TailwindCSS 4 · TypeScript strict · i18next |
| Tipos | `@repo/types` (workspace package compartido) |
| Agent | Bash puro (sin dependencias exóticas), funciona en cualquier distro Linux |
| Deploy | Docker Compose (todo en contenedores; variante de VM: Postgres/Redis en el host) |
| Auth | Cookies HttpOnly (access 15min + refresh 7d con rotación de jti) · blacklist/cutoff en Redis · "cerrar sesión en todos los dispositivos" · auto-logout por inactividad · Google OAuth opcional |
| Email | SMTP (cualquier servidor), mail.baby o Amazon SES, con templates i18n. Se usa en el registro de usuarios y en las alertas |

## Estructura del repo

```
scenter/
├── apps/
│   ├── backend/         # Express + Prisma + BullMQ
│   │   ├── prisma/      # schema declarativo (db push, sin migration files)
│   │   ├── src/
│   │   │   ├── assets/  # agent.sh, install.sh, uninstall.sh (servidos por la API)
│   │   │   ├── jobs/    # CVE sync, CVE auto-apply, agent offline sweep, purges, scheduled shell
│   │   │   ├── lib/     # core: alerts, CVEs, backups, probes, email, tickets, roadmap, landingHtml (SSR)
│   │   │   ├── routes/  # REST endpoints + /v1 público + /_render/landing (SSR)
│   │   │   └── scripts/ # CVE backfill
│   │   ├── Dockerfile
│   │   └── .env.example
│   └── frontend/        # React + Vite + Tailwind
│       ├── public/      # favicon, robots, logos de paneles
│       ├── src/
│       │   ├── components/  # ui compartida
│       │   ├── features/    # screens separados del Dashboard
│       │   ├── locales/     # una carpeta por idioma (pt-BR/, en/, es/), un JSON por namespace
│       │   ├── pages/       # Landing, Dashboard, Login, Signup, InstallApprove
│       │   ├── lib/         # AuthContext, api client, router, helpers de locale
│       │   └── i18n.ts      # setup de i18next (idiomas descubiertos por carpeta)
│       ├── Dockerfile
│       ├── nginx.conf             # variante de VM
│       └── nginx.selfhosted.conf  # self-hosted (proxy de /api y /agent hacia el backend)
├── packages/
│   └── types/           # tipos compartidos entre front y back
├── scripts/             # i18n-check.mjs, i18n-new.mjs (pnpm i18n:check / i18n:new)
├── docs/                # traducciones pt-BR/ y es/, TRANSLATING.md
├── .env.example                     # self-hosted (docker-compose.selfhosted.yml)
├── docker-compose.yml               # variante de VM (Postgres/Redis en el host)
├── docker-compose.selfhosted.yml    # self-hosted (open source)
├── DOCKER.md            # operación en contenedores
├── LICENSE              # MIT
├── turbo.json
└── package.json
```

## Setup local (dev)

**Requisitos previos:** Node 22.x, pnpm 10.x, Postgres 16+ y Redis 7+ en
ejecución.

```bash
git clone https://github.com/silastammerik/scenter
cd scenter
pnpm install

cp apps/backend/.env.example apps/backend/.env
cp apps/frontend/.env.example apps/frontend/.env
# (editar DATABASE_URL, REDIS_URL etc. en el .env del backend)

# sync del schema en Postgres (declarativo, sin migrations)
pnpm --filter @scenter/backend prisma db push
pnpm --filter @scenter/backend prisma generate

# levantar todo en paralelo
pnpm dev
```

Backend en `:3010` (default del `.env.example`; ajústalo con `PORT`),
frontend en `:5174` (Vite hace el proxy de `/api` y `/agent` hacia el
backend).

## Docker

- **Self-hosted**: [docker-compose.selfhosted.yml](../../docker-compose.selfhosted.yml),
  sección [Primeros pasos](#primeros-pasos-self-hosted).
- **Variante de VM con Postgres/Redis en el host**: `docker-compose.yml`,
  consulta [DOCKER.md](DOCKER.md).

## Instalación del agent

En el servidor Linux que quieres monitorear:

```bash
# self-hosted: tu dominio
curl -fsSL https://TU-DOMINIO.com/agent/install.sh | sudo bash
```

Sin token. El agent abre un *device code* de 8 caracteres, muestra la URL de
aprobación y se queda en polling hasta que confirmes en el dashboard
(`/install/XXXX-XXXX`). Patrón **gh CLI**.

### Windows (nuevo)

La compatibilidad con Windows es nueva. El agent es un script de PowerShell
(sin binario, sin módulos de terceros) para Windows Server 2016, 2019, 2022 y
2025 y Windows 10/11, en Windows PowerShell 5.1 o PowerShell 7. En un
PowerShell abierto **como administrador**:

```powershell
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
irm https://TU-DOMINIO.com/agent/install.ps1 | iex
```

El mismo flujo de device code. El instalador se niega a ejecutarse sin
elevación y solo acepta HTTPS. Instala en `C:\Program Files\sCenter`, guarda el
token en `C:\ProgramData\sCenter` (DPAPI, ACL solo para SYSTEM y
Administradores) y registra dos tareas programadas que se ejecutan como SYSTEM.
Para quitarlo, ejecuta `irm https://TU-DOMINIO.com/agent/uninstall.ps1 | iex`
de la misma forma. Lista de pruebas manuales (en inglés):
[docs/windows-agent-test-checklist.md](../windows-agent-test-checklist.md).

## Scripts útiles

```bash
pnpm dev                                        # todo en paralelo
pnpm build                                      # turbo build
pnpm type-check                                 # tsc --noEmit en todos los workspaces
pnpm --filter @scenter/backend prisma studio    # GUI de la base de datos
pnpm --filter @scenter/frontend exec tsc --noEmit  # type-check solo del front
```

## Roadmap

- [x] MVP core (recursos, CVEs, hardening, alertas, backups, probes)
- [x] i18n en 3 idiomas (pt-BR / en / es)
- [x] Device-code install flow
- [x] Self-hosted en contenedores (1 dominio, sin paywall)
- [ ] Imágenes de contenedor publicadas (GHCR) + CI
- [ ] Firma del agent (ed25519)
- [ ] API v1 pública estable + SDK
- [ ] Mobile push notifications
- [ ] Manifests para k8s

## Convenciones

- **Strings user-facing nunca en hardcode**: usa `t('namespace:key')` vía i18next
- **El backend valida todo con Zod** antes de tocar Prisma
- **El frontend se tipa vía `@repo/types`**: nada de tipos duplicados entre front y back
- **Commits en pt-BR** siguiendo conventional commits (`feat:`, `fix:`, `chore:`, etc.)
- **Sin migration files de Prisma**: schema declarativo vía `db push`, la fuente de verdad es el `schema.prisma`

## Traducciones

sCenter está disponible en portugués, inglés y español. Para agregar un
idioma solo hay que crear una carpeta de archivos JSON, sin tocar código. El
paso a paso está en la [guía de traducción](TRANSLATING.md). Los idiomas de
la comunidad son bienvenidos, aunque estén incompletos.

## Licencia

[MIT](../../LICENSE), open source de verdad:

- **Puedes**: usar, modificar, redistribuir y correr en producción, incluso
  comercialmente, sin pedir permiso.
- **Única condición**: mantener el aviso de copyright y el texto de la
  licencia en las copias.
- **Sin garantía**: el software se entrega "tal cual".

Las contribuciones son bienvenidas: abre un issue o un pull request (consulta
el [CONTRIBUTING](CONTRIBUTING.md)).

---

**Contacto:** [silas@tammerik.com](mailto:silas@tammerik.com) · [@silastisilva en X](https://x.com/silastisilva) · [issues en GitHub](https://github.com/silastammerik/scenter/issues)
