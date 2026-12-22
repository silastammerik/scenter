#!/usr/bin/env node
// Creates a new language folder, ready to translate.
//
//   pnpm i18n:new <code> "<Native name>" [flag]
//   pnpm i18n:new fr "Français" 🇫🇷
//   pnpm i18n:new pt-PT "Português (Portugal)" 🇵🇹 --from pt-BR
//
// It copies every translation file from English (or --from <code>) so you
// translate the values in place. Nothing else needs to be registered: the app
// discovers languages by the folders in apps/frontend/src/locales/.

import { cpSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOCALES_DIR = join(ROOT, 'apps/frontend/src/locales');

const args = process.argv.slice(2);
const fromIdx = args.indexOf('--from');
const from = fromIdx === -1 ? 'en' : args[fromIdx + 1];
if (fromIdx !== -1) args.splice(fromIdx, 2);
const [code, name, flag] = args;

const usage = 'Usage: pnpm i18n:new <code> "<Native name>" [flag] [--from <code>]\nExample: pnpm i18n:new fr "Français" 🇫🇷';
if (!code || !name) {
  console.error(usage);
  process.exit(2);
}
// BCP-47: language (2-3 letters) + optional script/region, e.g. fr, pt-PT, zh-Hans.
if (!/^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|\d{3}))?$/.test(code)) {
  console.error(`"${code}" is not a valid language code. Use forms like fr, de, pt-PT, zh-Hans.`);
  process.exit(2);
}
if (!from || !existsSync(join(LOCALES_DIR, from, '_meta.json'))) {
  console.error(`Base language "${from}" not found in ${LOCALES_DIR}`);
  process.exit(2);
}
const target = join(LOCALES_DIR, code);
if (existsSync(target)) {
  console.error(`${code} already exists. Edit the files in apps/frontend/src/locales/${code}/`);
  process.exit(1);
}

cpSync(join(LOCALES_DIR, from), target, { recursive: true });

let englishName;
try {
  englishName = new Intl.DisplayNames(['en'], { type: 'language' }).of(code);
} catch {
  // unknown to this Node build: left out
}
const RTL = new Set(['ar', 'he', 'fa', 'ur', 'ps', 'yi', 'dv', 'ckb', 'sd', 'ug']);
const meta = {
  name,
  ...(englishName && englishName !== code ? { englishName } : {}),
  flag: flag ?? '🌐',
  dir: RTL.has(code.split('-')[0]) ? 'rtl' : 'ltr',
  intl: code,
  og: code.replace('-', '_'),
};
writeFileSync(join(target, '_meta.json'), JSON.stringify(meta, null, 2) + '\n');

const files = readdirSync(target).filter((f) => f.endsWith('.json') && f !== '_meta.json');
console.log(`Created apps/frontend/src/locales/${code}/ with ${files.length} files copied from "${from}".

Next steps:
  1. Translate the values (never the keys, never the {{placeholders}}) in
     apps/frontend/src/locales/${code}/*.json
  2. Check your work:   pnpm i18n:check ${code}
  3. See it running:    pnpm dev  → pick "${name}" in the language menu
  4. Open a pull request to the develop branch.

Guide: docs/TRANSLATING.md`);
