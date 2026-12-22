#!/usr/bin/env node
// Checks every translation against the source language (pt-BR).
//
//   pnpm i18n:check            all languages
//   pnpm i18n:check fr         one language
//   pnpm i18n:check --strict   missing keys fail for every language
//
// Reports, per language: missing keys, keys that no longer exist in the
// source, placeholders ({{name}}) that differ from the source, and files
// that are not valid JSON. Core languages (pt-BR, en, es) must be complete;
// community languages may be partial (missing keys fall back to English).

import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOCALES_DIR = join(ROOT, 'apps/frontend/src/locales');
const SOURCE = 'pt-BR';
const CORE = new Set(['pt-BR', 'en', 'es']);
const META_FILE = '_meta.json';
// i18next plural suffixes: languages differ in which forms they use, so a
// plural key is compared by its base name.
const PLURAL = /_(zero|one|two|few|many|other)$/;

const args = process.argv.slice(2);
const strict = args.includes('--strict');
const only = args.filter((a) => !a.startsWith('--'));

let errors = 0;
let warnings = 0;
const fail = (msg) => (errors++, console.log(`  ✗ ${msg}`));
const warn = (msg) => (warnings++, console.log(`  ! ${msg}`));

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    fail(`${file.replace(ROOT + '/', '')}: invalid JSON (${err.message})`);
    return null;
  }
}

/** { "a.b": "text" } for every string leaf. */
function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj ?? {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
    else out[key] = v;
  }
  return out;
}

const placeholders = (s) =>
  typeof s === 'string' ? [...s.matchAll(/\{\{\s*([\w.]+)/g)].map((m) => m[1]).sort().join(',') : '';

const namespaces = (locale) =>
  readdirSync(join(LOCALES_DIR, locale))
    .filter((f) => f.endsWith('.json') && f !== META_FILE)
    .map((f) => f.slice(0, -5))
    .sort();

const locales = readdirSync(LOCALES_DIR, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(LOCALES_DIR, d.name, META_FILE)))
  .map((d) => d.name)
  .sort();

for (const wanted of only) {
  if (!locales.includes(wanted)) {
    console.error(`Unknown language "${wanted}". Available: ${locales.join(', ')}`);
    process.exit(2);
  }
}

const source = {};
for (const ns of namespaces(SOURCE)) {
  source[ns] = flatten(readJson(join(LOCALES_DIR, SOURCE, `${ns}.json`)));
}
const sourceTotal = Object.values(source).reduce((n, keys) => n + Object.keys(keys).length, 0);

console.log(`Source: ${SOURCE} · ${Object.keys(source).length} files · ${sourceTotal} keys\n`);

for (const locale of locales) {
  if (only.length ? !only.includes(locale) : false) continue;
  console.log(`${locale}`);

  const meta = readJson(join(LOCALES_DIR, locale, META_FILE));
  if (meta && typeof meta.name !== 'string') fail(`${META_FILE}: "name" is required`);
  if (meta?.dir && !['ltr', 'rtl'].includes(meta.dir)) fail(`${META_FILE}: "dir" must be ltr or rtl`);
  if (locale === SOURCE) {
    console.log('  ✓ source language\n');
    continue;
  }

  const mustBeComplete = strict || CORE.has(locale);
  const own = namespaces(locale);
  let translated = 0;
  const missing = [];

  for (const ns of own) {
    if (!source[ns]) fail(`${ns}.json does not exist in ${SOURCE} (remove or rename it)`);
  }

  for (const [ns, sourceKeys] of Object.entries(source)) {
    const file = join(LOCALES_DIR, locale, `${ns}.json`);
    const keys = existsSync(file) ? flatten(readJson(file)) : {};
    const bases = new Set(Object.keys(keys).map((k) => k.replace(PLURAL, '')));

    for (const [key, text] of Object.entries(sourceKeys)) {
      const base = key.replace(PLURAL, '');
      if (!(key in keys) && !(PLURAL.test(key) && bases.has(base))) {
        missing.push(`${ns}:${key}`);
        continue;
      }
      translated++;
      if (key in keys && placeholders(keys[key]) !== placeholders(text)) {
        fail(`${ns}:${key} placeholders differ: source {{${placeholders(text)}}}, here {{${placeholders(keys[key])}}}`);
      }
    }

    const sourceBases = new Set(Object.keys(sourceKeys).map((k) => k.replace(PLURAL, '')));
    for (const key of Object.keys(keys)) {
      if (!(key in sourceKeys) && !(PLURAL.test(key) && sourceBases.has(key.replace(PLURAL, '')))) {
        warn(`${ns}:${key} is not in ${SOURCE} anymore (safe to delete)`);
      }
    }
  }

  const pct = sourceTotal ? Math.floor((translated / sourceTotal) * 100) : 100;
  if (missing.length) {
    const report = mustBeComplete ? fail : warn;
    const shown = missing.slice(0, 15);
    report(`${missing.length} missing key(s)${mustBeComplete ? '' : ' (they fall back to English)'}:`);
    for (const key of shown) console.log(`      ${key}`);
    if (missing.length > shown.length) console.log(`      … and ${missing.length - shown.length} more`);
  }
  console.log(`  ${missing.length ? '·' : '✓'} ${pct}% translated (${translated}/${sourceTotal})\n`);
}

console.log(errors ? `Failed: ${errors} error(s), ${warnings} warning(s)` : `OK: 0 errors, ${warnings} warning(s)`);
process.exit(errors ? 1 : 0);
