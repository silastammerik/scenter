[English](../../CONTRIBUTING.md) · [Português](../pt-BR/CONTRIBUTING.md) · **Español**

# Contribuir a sCenter

Gracias por tu interés en contribuir. Las correcciones, mejoras,
traducciones y reportes de bugs son bienvenidos.

> **¿Encontraste una falla de seguridad?** No abras un issue público. Sigue
> el [SECURITY.md](SECURITY.md).

## Antes de empezar

- **Bug o duda:** abre un [issue](https://github.com/silastammerik/scenter/issues)
  describiendo qué pasó, qué esperabas y cómo reproducirlo (versión de
  sCenter, self-hosted o SaaS, sistema del servidor monitoreado).
- **Cambio grande** (feature nueva, cambio de schema, cambio de dependencia):
  abre un issue antes para alinear la idea. Evita trabajo perdido.
- **Cambio pequeño** (typo, ajuste de texto, corrección puntual): puedes
  enviar el PR directo.

## Entorno de desarrollo

**Requisitos previos:** Node 22.x, pnpm 10.x, Postgres 16+ y Redis 7+ en
ejecución. Docker no es obligatorio.

```bash
git clone https://github.com/<tu-usuario>/scenter
cd scenter
pnpm install

cp apps/backend/.env.example apps/backend/.env
cp apps/frontend/.env.example apps/frontend/.env
# edita DATABASE_URL, REDIS_URL etc. en el .env del backend

pnpm --filter @scenter/backend prisma db push
pnpm --filter @scenter/backend prisma generate

pnpm dev
```

El backend levanta en `:3010` y el frontend en `:5174`. Más detalles en la
sección "Setup local (dev)" del [README](README.md).

Para probar el build self-hosted (sin pantallas de cobro), levanta el
backend con `SELF_HOSTED=true` y el frontend con `VITE_SELF_HOSTED=true`.

## Flujo de branches

```
tu branch  ──PR──▶  develop  ──merge──▶  main  ──▶  release (tag vX.Y.Z)
```

- Crea tu branch a partir de `develop` (`feat/mi-feature`, `fix/mi-bug`).
- Abre el PR **hacia `develop`**, nunca directo hacia `main`.
- `main` solo recibe merges de `develop`. La versión y el `CHANGELOG.md` los
  actualiza el mantenedor al momento de la release, así que **no cambies la
  versión ni el CHANGELOG en tu PR**.

## Commits

Usamos [Conventional Commits](https://www.conventionalcommits.org/es/),
con mensajes en pt-BR. Siguen siendo obligatorios porque mantienen legibles
el historial y el CHANGELOG, pero ya no definen la versión automáticamente:
las releases son manuales (el mantenedor sube la versión, escribe la sección
del CHANGELOG y crea el tag).

| Tipo | Cuándo usarlo |
|---|---|
| `feat:` | funcionalidad nueva |
| `fix:` | corrección de bug |
| `perf:` | mejora de rendimiento |
| `docs:` | solo documentación |
| `refactor:` | cambio interno sin alterar el comportamiento |
| `chore:` / `ci:` | mantenimiento, dependencias, automatización |

Ejemplo: `fix(agent): tratar timeout na coleta de pacotes`

## Convenciones de código

- **Los textos de pantalla nunca van en hardcode.** Usa `t('namespace:key')`
  vía i18next, con la clave en `apps/frontend/src/locales/`.
- **El backend valida toda entrada con Zod** antes de tocar Prisma.
- **Los tipos compartidos van en `@repo/types`.** Nada de tipos duplicados
  entre front y back.
- **Sin archivos de migration de Prisma.** El schema es declarativo
  (`prisma db push`) y la fuente de verdad es el `schema.prisma`.
- **Nunca hagas commit de secretos**: `.env`, tokens, claves, contraseñas o
  datos de clientes reales (tampoco en ejemplos ni tests).

## Traducciones

sCenter está en portugués, inglés y español, y acepta idiomas de la
comunidad. El paso a paso para agregar o corregir un idioma está en la
[guía de traducción](TRANSLATING.md). La regla para quien toca el código:

- el texto que ve el usuario nunca va en hardcode;
- las claves nuevas entran en `pt-BR`, `en` y `es` en el mismo pull request;
- `pnpm i18n:check` tiene que pasar.

## Antes de abrir el PR

```bash
pnpm type-check
pnpm build
pnpm i18n:check
```

Los tres tienen que pasar. En el PR, cuenta:

- qué cambia y por qué;
- cómo lo probaste;
- si modifica el `schema.prisma`, variables de entorno o el agent (eso
  afecta a quien ya tiene sCenter instalado).

Los PRs pequeños y enfocados en un solo tema se revisan más rápido.

## Licencia

El proyecto usa la licencia [MIT](../../LICENSE). Al enviar una
contribución, aceptas que se distribuya bajo la misma licencia.
