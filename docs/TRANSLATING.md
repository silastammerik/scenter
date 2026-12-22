# Translating sCenter

**English** · [Português](pt-BR/TRANSLATING.md) · [Español](es/TRANSLATING.md)

sCenter ships in Portuguese (Brazil), English and Spanish. Adding a language, or
fixing one, means editing JSON files. You do not need to know React or
TypeScript, and no code has to change.

## How it works

Every language is a folder in `apps/frontend/src/locales/`:

```
apps/frontend/src/locales/
├── pt-BR/          source language: every text is born here
├── en/             fallback: used when a translation is missing a text
├── es/
└── fr/             a new language is just a new folder
    ├── _meta.json  the language name, flag and formats
    ├── common.json
    ├── server.json
    └── …           one file per area of the product
```

The app, the API and the emails all read these same files. A folder that has a
`_meta.json` shows up in the language menu on the next build.

A translation can be incomplete. Any text that is missing falls back to English,
then to Portuguese, so a half-finished language never breaks a screen.

## Add a language

You need [Node.js 22+](https://nodejs.org) and [pnpm](https://pnpm.io).

```bash
git clone https://github.com/silastammerik/scenter.git
cd scenter
pnpm install

# code, name written in the language itself, flag
pnpm i18n:new fr "Français" 🇫🇷
```

This creates `apps/frontend/src/locales/fr/` with every file copied from
English. Now translate the values:

```json
{
  "save": "Save",
  "servers_count": "{{count}} servers"
}
```

becomes

```json
{
  "save": "Enregistrer",
  "servers_count": "{{count}} serveurs"
}
```

Use a language code in the [BCP 47](https://en.wikipedia.org/wiki/IETF_language_tag)
form: `fr`, `de`, `it`, `pt-PT`, `zh-Hans`. To start from another language
instead of English, add `--from`, for example
`pnpm i18n:new pt-PT "Português (Portugal)" 🇵🇹 --from pt-BR`.

## Rules

1. **Translate values, never keys.** In `"save": "Save"`, only `"Save"` changes.
2. **Keep placeholders exactly as they are.** `{{count}}`, `{{name}}` and
   similar are filled in by the app. You can move them inside the sentence.
3. **Keep tags as they are.** `<strong>…</strong>`, `<1>…</1>` and similar mark
   bold text or links. Translate the text inside, keep the tag.
4. **Do not translate** product names (sCenter, cPanel, WHM, Plesk), commands,
   file paths, or technical terms your community uses in English (CVE, SSH,
   backup, kernel).
5. **Plurals.** Keys ending in `_one` and `_other` are the singular and plural
   of the same text. If your language has more forms, add them with the same
   base name: `_zero`, `_two`, `_few`, `_many`. The app picks the right one.
6. **Keep the tone**: short, direct, informal but respectful.

## The `_meta.json` file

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

| Field | What it is |
|---|---|
| `name` | The language name, written in the language itself. Shown in the menu. Required. |
| `englishName` | The name in English. Used when the AI translates roadmap suggestions. |
| `flag` | The emoji shown next to the name. |
| `dir` | `ltr`, or `rtl` for right-to-left languages such as Arabic and Hebrew. |
| `intl` | Full locale used to format dates and numbers (`fr-FR`, `de-DE`, `es-419`). |
| `og` | The value for social sharing previews (`fr_FR`). |

## Check your work

```bash
pnpm i18n:check fr
```

It lists texts that are still missing, keys that no longer exist, and
placeholders that do not match the source. Missing texts are only a warning for
community languages.

To see the result on screen:

```bash
pnpm dev
```

Open the app and pick your language in the language menu. Setting up the
database and the rest of the environment is described in
[CONTRIBUTING.md](../CONTRIBUTING.md).

## Send it

Open a pull request to the `develop` branch with a title like
`feat(i18n): add French`. Partial translations are welcome: say in the pull
request which areas are done.

## Fix or improve an existing translation

Edit the text in `apps/frontend/src/locales/<language>/` and open a pull
request. No tooling is needed for a small fix: you can do it with the pencil
icon on GitHub.

## Keep a language up to date

When new texts are added to sCenter, they appear in Portuguese first, and in
English and Spanish in the same pull request. Other languages show the English
text until someone translates it. Run `pnpm i18n:check <code>` at any time to
see what is new.

## For developers

- Never write user-facing text in the code. Add a key to
  `apps/frontend/src/locales/pt-BR/<file>.json` and to `en` and `es` in the
  same pull request, then use it:
  - React: `const { t } = useTranslation('server'); t('tab.overview')`
  - Outside React: `i18n.t('server:tab.overview')`
  - Backend: `t('backend-api:auth.email_taken')`, or `tr(locale, key)` when
    there is no request (emails, background jobs). See `apps/backend/src/lib/i18n.ts`.
- Files named `backend-*.json` are used only by the API and the emails. The rest
  is used by the web app.
- Format dates and numbers with the helpers in `apps/frontend/src/lib/intl.ts`
  so they follow the language chosen in sCenter, not the browser.
- `pnpm i18n:check` must pass before a pull request is merged: Portuguese,
  English and Spanish have to stay complete.
