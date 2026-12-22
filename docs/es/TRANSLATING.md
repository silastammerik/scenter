# Traducir sCenter

[English](../TRANSLATING.md) · [Português](../pt-BR/TRANSLATING.md) · **Español**

sCenter viene en portugués (Brasil), inglés y español. Agregar un idioma, o
corregir uno, significa editar archivos JSON. No necesitas saber React ni
TypeScript, y no hay que cambiar nada de código.

## Cómo funciona

Cada idioma es una carpeta en `apps/frontend/src/locales/`:

```
apps/frontend/src/locales/
├── pt-BR/          idioma de origen: todo texto nace aquí
├── en/             fallback: se usa cuando a una traducción le falta un texto
├── es/
└── fr/             un idioma nuevo es solo una carpeta nueva
    ├── _meta.json  el nombre del idioma, la bandera y los formatos
    ├── common.json
    ├── server.json
    └── …           un archivo por área del producto
```

La app, la API y los emails leen estos mismos archivos. Una carpeta que tiene
un `_meta.json` aparece en el menú de idiomas en el siguiente build.

Una traducción puede estar incompleta. Cualquier texto que falte cae al
inglés, y después al portugués, así que un idioma a medio terminar nunca rompe
una pantalla.

## Agregar un idioma

Necesitas [Node.js 22+](https://nodejs.org) y [pnpm](https://pnpm.io).

```bash
git clone https://github.com/silastammerik/scenter.git
cd scenter
pnpm install

# código, nombre escrito en el propio idioma, bandera
pnpm i18n:new fr "Français" 🇫🇷
```

Esto crea `apps/frontend/src/locales/fr/` con todos los archivos copiados del
inglés. Ahora traduce los valores:

```json
{
  "save": "Save",
  "servers_count": "{{count}} servers"
}
```

se convierte en

```json
{
  "save": "Enregistrer",
  "servers_count": "{{count}} serveurs"
}
```

Usa un código de idioma en formato [BCP 47](https://en.wikipedia.org/wiki/IETF_language_tag):
`fr`, `de`, `it`, `pt-PT`, `zh-Hans`. Para partir de otro idioma en lugar del
inglés, agrega `--from`, por ejemplo
`pnpm i18n:new pt-PT "Português (Portugal)" 🇵🇹 --from pt-BR`.

## Reglas

1. **Traduce los valores, nunca las claves.** En `"save": "Save"`, solo cambia
   `"Save"`.
2. **Mantén los placeholders exactamente como están.** `{{count}}`, `{{name}}`
   y similares los completa la app. Puedes moverlos dentro de la frase.
3. **Mantén las etiquetas como están.** `<strong>…</strong>`, `<1>…</1>` y
   similares marcan texto en negrita o enlaces. Traduce el texto de adentro,
   conserva la etiqueta.
4. **No traduzcas** nombres de producto (sCenter, cPanel, WHM, Plesk),
   comandos, rutas de archivos, ni términos técnicos que tu comunidad usa en
   inglés (CVE, SSH, backup, kernel).
5. **Plurales.** Las claves que terminan en `_one` y `_other` son el singular
   y el plural del mismo texto. Si tu idioma tiene más formas, agrégalas con
   el mismo nombre base: `_zero`, `_two`, `_few`, `_many`. La app elige la
   correcta.
6. **Mantén el tono**: corto, directo, informal pero respetuoso.

## El archivo `_meta.json`

```json
{
  "name": "Français",
  "englishName": "French",
  "flag": "🇫🇷",
  "dir": "ltr",
  "intl": "fr-FR",
  "og": "fr_FR"
}
```

| Campo | Qué es |
|---|---|
| `name` | El nombre del idioma, escrito en el propio idioma. Se muestra en el menú. Obligatorio. |
| `englishName` | El nombre en inglés. Se usa cuando la IA traduce sugerencias del roadmap. |
| `flag` | El emoji que se muestra junto al nombre. |
| `dir` | `ltr`, o `rtl` para idiomas que se escriben de derecha a izquierda, como el árabe y el hebreo. |
| `intl` | Locale completo usado para formatear fechas y números (`fr-FR`, `de-DE`, `es-419`). |
| `og` | El valor para las vistas previas al compartir en redes sociales (`fr_FR`). |

## Revisa tu trabajo

```bash
pnpm i18n:check fr
```

Lista los textos que todavía faltan, las claves que ya no existen y los
placeholders que no coinciden con el origen. Los textos faltantes son solo una
advertencia para los idiomas de la comunidad.

Para ver el resultado en pantalla:

```bash
pnpm dev
```

Abre la app y elige tu idioma en el menú de idiomas. La configuración de la
base de datos y del resto del entorno está descrita en
[CONTRIBUTING.md](CONTRIBUTING.md).

## Envíalo

Abre un pull request hacia la branch `develop` con un título como
`feat(i18n): add French`. Las traducciones parciales son bienvenidas: indica
en el pull request qué áreas están listas.

## Corregir o mejorar una traducción existente

Edita el texto en `apps/frontend/src/locales/<idioma>/` y abre un pull
request. No hace falta ninguna herramienta para una corrección pequeña: puedes
hacerla con el ícono del lápiz en GitHub.

## Mantener un idioma al día

Cuando se agregan textos nuevos a sCenter, aparecen primero en portugués, y en
inglés y español en el mismo pull request. Los demás idiomas muestran el texto
en inglés hasta que alguien lo traduzca. Ejecuta `pnpm i18n:check <código>` en
cualquier momento para ver qué hay de nuevo.

## Para desarrolladores

- Nunca escribas texto visible para el usuario en el código. Agrega una clave
  en `apps/frontend/src/locales/pt-BR/<archivo>.json` y en `en` y `es` en el
  mismo pull request, y después úsala:
  - React: `const { t } = useTranslation('server'); t('tab.overview')`
  - Fuera de React: `i18n.t('server:tab.overview')`
  - Backend: `t('backend-api:auth.email_taken')`, o `tr(locale, key)` cuando
    no hay request (emails, jobs en background). Consulta
    `apps/backend/src/lib/i18n.ts`.
- Los archivos llamados `backend-*.json` los usan solo la API y los emails. El
  resto lo usa la app web.
- Formatea fechas y números con los helpers de `apps/frontend/src/lib/intl.ts`
  para que sigan el idioma elegido en sCenter, no el del navegador.
- `pnpm i18n:check` tiene que pasar antes de hacer merge de un pull request:
  portugués, inglés y español tienen que seguir completos.
