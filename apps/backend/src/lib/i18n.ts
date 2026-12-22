// i18n do backend — idiomas e textos vêm dos MESMOS arquivos do frontend
// (`apps/frontend/src/locales/<código>/*.json`), lidos do disco. Assim quem
// traduz mexe num lugar só e adicionar um idioma não exige alterar código
// (ver docs/TRANSLATING.md).
//
// - Idiomas disponíveis = pastas que têm `_meta.json`.
// - Os arquivos `backend-*.json` são os namespaces só do backend (emails,
//   erros da API, alertas). O frontend não os inclui no bundle.
// - `t('ns:chave.aninhada', { var })` traduz no idioma do request atual
//   (header `Accept-Language`, que o frontend manda com o idioma ativo).
// - `tr(locale, …)` traduz num idioma explícito (emails, jobs em background).
// - Key ausente cai pra `en` e depois `pt-BR` (origem). Sem nada, devolve a key.
//
// Lido via fs (não import) pra evitar problemas de rootDir do tsc e de bundling
// cross-package. O diretório é resolvido pra dev (cwd = apps/backend) e Docker
// (locales copiados pra /app/locales no Dockerfile do backend).

import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';

/** Idioma de origem: toda key nasce aqui. */
export const SOURCE_LOCALE = 'pt-BR';
/** Idioma usado quando uma tradução ainda não tem a key. */
export const FALLBACK_LOCALE = 'en';

export interface LocaleMeta {
  name: string;
  englishName?: string;
  flag?: string;
  dir?: 'ltr' | 'rtl';
  /** Tag BCP-47 completa pra `Intl` (ex: `en-US`). */
  intl?: string;
  og?: string;
}

type Bundle = Record<string, unknown>;

/** Candidatos de diretório de locales, em ordem de prioridade. */
function localesDirCandidates(): string[] {
  return [
    process.env.LOCALES_DIR,
    process.env.LANDING_LOCALES_DIR, // nome antigo, mantido por compat
    path.resolve(process.cwd(), 'locales'), // Docker runtime (COPY no Dockerfile)
    path.resolve(process.cwd(), '../frontend/src/locales'), // dev (cwd = apps/backend)
    path.resolve(process.cwd(), 'apps/frontend/src/locales'), // dev (cwd = repo root)
  ].filter((p): p is string => Boolean(p));
}

let resolvedDir: string | null | undefined; // undefined = não tentou; null = não achou

export function resolveLocalesDir(): string | null {
  if (resolvedDir !== undefined) return resolvedDir;
  for (const dir of localesDirCandidates()) {
    try {
      if (fs.existsSync(path.join(dir, SOURCE_LOCALE, '_meta.json'))) {
        resolvedDir = dir;
        return dir;
      }
    } catch {
      // ignora
    }
  }
  console.warn('[i18n] nenhum diretório de locales encontrado — textos ficam sem tradução');
  resolvedDir = null;
  return null;
}

let metaCache: Record<string, LocaleMeta> | null = null;

function loadMeta(): Record<string, LocaleMeta> {
  if (metaCache) return metaCache;
  const out: Record<string, LocaleMeta> = {};
  const dir = resolveLocalesDir();
  if (dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      try {
        const raw = fs.readFileSync(path.join(dir, entry.name, '_meta.json'), 'utf8');
        out[entry.name] = JSON.parse(raw) as LocaleMeta;
      } catch {
        // pasta sem _meta.json válido não é um idioma
      }
    }
  }
  if (!out[SOURCE_LOCALE]) out[SOURCE_LOCALE] = { name: 'Português (Brasil)', intl: 'pt-BR' };
  metaCache = out;
  return out;
}

/** Idiomas disponíveis (origem primeiro, depois o fallback, depois alfabético). */
export function listLocales(): string[] {
  const rank = (c: string) => (c === SOURCE_LOCALE ? 0 : c === FALLBACK_LOCALE ? 1 : 2);
  return Object.keys(loadMeta()).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

export function isSupportedLocale(value: unknown): value is string {
  return typeof value === 'string' && Object.hasOwn(loadMeta(), value);
}

export function localeMeta(locale: string): LocaleMeta {
  return loadMeta()[locale] ?? { name: locale };
}

/** Tag BCP-47 pra `Intl`/`toLocaleString` (ex: `en` → `en-US`, `es` → `es-419`). */
export function intlTag(locale: string): string {
  return localeMeta(locale).intl ?? locale;
}

/**
 * Casa uma tag de idioma com os idiomas disponíveis: tag exata (sem
 * diferenciar maiúsculas) e depois mesmo idioma base (`pt-PT` → `pt-BR`,
 * `en-GB` → `en`).
 */
export function matchLocale(tag: string | null | undefined): string | null {
  if (!tag) return null;
  const lower = tag.trim().toLowerCase();
  if (!lower) return null;
  const all = listLocales();
  const exact = all.find((c) => c.toLowerCase() === lower);
  if (exact) return exact;
  const base = lower.split('-')[0];
  return (
    all.find((c) => c.toLowerCase() === base) ??
    all.find((c) => c.toLowerCase().split('-')[0] === base) ??
    null
  );
}

/**
 * Parser tolerante do header `Accept-Language`: devolve o primeiro idioma da
 * lista que temos. Ignora q-values — pra um cliente que manda
 * `en-GB, pt-BR;q=0.9` priorizamos `en` (o que o user quer ler).
 */
export function parseAcceptLanguage(header: string | undefined | null): string | null {
  if (!header) return null;
  for (const part of header.split(',')) {
    const found = matchLocale(part.split(';')[0]);
    if (found) return found;
  }
  return null;
}

// ── Bundles ──────────────────────────────────────────────────────────

const bundleCache = new Map<string, Bundle>();

/** Lê `<locale>/<ns>.json` (cache em memória; `{}` se não existir). */
export function loadNamespace(locale: string, ns: string): Bundle {
  const cacheKey = `${locale}/${ns}`;
  const cached = bundleCache.get(cacheKey);
  if (cached) return cached;
  let bundle: Bundle = {};
  const dir = resolveLocalesDir();
  // `locale` e `ns` viram caminho de arquivo: só aceita nomes simples.
  if (dir && isSupportedLocale(locale) && /^[A-Za-z0-9_-]+$/.test(ns)) {
    const file = path.join(dir, locale, `${ns}.json`);
    try {
      if (fs.existsSync(file)) bundle = JSON.parse(fs.readFileSync(file, 'utf8')) as Bundle;
    } catch (err) {
      console.warn(`[i18n] falha lendo ${locale}/${ns}.json:`, (err as Error).message);
    }
  }
  bundleCache.set(cacheKey, bundle);
  return bundle;
}

function readDotted(bundle: Bundle, key: string): string | undefined {
  const v = key.split('.').reduce<unknown>((o, k) => {
    if (o && typeof o === 'object') return (o as Record<string, unknown>)[k];
    return undefined;
  }, bundle);
  return typeof v === 'string' ? v : undefined;
}

export type TrVars = Record<string, string | number | null | undefined>;

function interpolate(template: string, vars?: TrVars): string {
  if (!vars) return template;
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (whole, name: string) => {
    const v = vars[name];
    return v == null ? whole : String(v);
  });
}

function lookup(locale: string, ns: string, key: string, vars?: TrVars): string | undefined {
  const bundle = loadNamespace(locale, ns);
  // Plural no padrão do i18next: `chave_one` / `chave_other` quando há `count`.
  if (typeof vars?.count === 'number') {
    try {
      const form = new Intl.PluralRules(intlTag(locale)).select(vars.count);
      const plural = readDotted(bundle, `${key}_${form}`) ?? readDotted(bundle, `${key}_other`);
      if (plural !== undefined) return plural;
    } catch {
      // tag inválida pro Intl — segue sem plural
    }
  }
  return readDotted(bundle, key);
}

/**
 * Traduz `ns:chave.aninhada` no idioma dado. Sem `ns:`, usa o namespace
 * `backend-api`. Interpola `{{var}}`. Fallback: idioma → en → pt-BR → a própria key.
 */
export function tr(locale: string, key: string, vars?: TrVars): string {
  const sep = key.indexOf(':');
  const ns = sep === -1 ? 'backend-api' : key.slice(0, sep);
  const path_ = sep === -1 ? key : key.slice(sep + 1);
  for (const candidate of new Set([locale, FALLBACK_LOCALE, SOURCE_LOCALE])) {
    const found = lookup(candidate, ns, path_, vars);
    if (found !== undefined) return interpolate(found, vars);
  }
  return key;
}

// ── Idioma do request ────────────────────────────────────────────────

const requestStore = new AsyncLocalStorage<{ locale: string }>();

/**
 * Middleware: guarda o idioma do request (Accept-Language) pra `t()` e
 * `currentLocale()` funcionarem em qualquer ponto do handler, sem passar
 * `req` adiante.
 */
export function localeMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers['accept-language'];
  const locale =
    parseAcceptLanguage(Array.isArray(header) ? header.join(',') : header) ?? SOURCE_LOCALE;
  requestStore.run({ locale }, next);
}

/** Idioma do request atual (pt-BR fora de um request, ex: jobs). */
export function currentLocale(): string {
  return requestStore.getStore()?.locale ?? SOURCE_LOCALE;
}

/** Traduz no idioma do request atual. Ver `tr`. */
export function t(key: string, vars?: TrVars): string {
  return tr(currentLocale(), key, vars);
}

/** Zera os caches (testes / reload de traduções). */
export function resetI18nCache(): void {
  resolvedDir = undefined;
  metaCache = null;
  bundleCache.clear();
}
