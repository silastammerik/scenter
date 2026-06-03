// landingDefaults — lê os textos default da landing dos MESMOS landing.json
// do frontend (fonte única, versionada no git). O SSR do hero precisa do texto
// final = override(banco) ?? default(json), então o backend precisa dos defaults.
//
// Lido via fs (não import) pra evitar problemas de rootDir do tsc e de bundling
// cross-package. O diretório é resolvido pra dev (cwd = apps/backend) e Docker
// (locales copiados pra /app/locales no Dockerfile do backend).

import fs from 'node:fs';
import path from 'node:path';
import { LANDING_LOCALES, type LandingLocale } from '@/lib/landingContent';

/** Candidatos de diretório de locales, em ordem de prioridade. */
function localesDirCandidates(): string[] {
  return [
    process.env.LANDING_LOCALES_DIR,
    path.resolve(process.cwd(), 'locales'), // Docker runtime (COPY no Dockerfile)
    path.resolve(process.cwd(), '../frontend/src/locales'), // dev (cwd = apps/backend)
    path.resolve(process.cwd(), 'apps/frontend/src/locales'), // dev (cwd = repo root)
  ].filter((p): p is string => Boolean(p));
}

type Bundle = Record<string, unknown>;

// Cache em memória — lido uma vez por locale no 1º acesso.
const bundleCache = new Map<LandingLocale, Bundle>();
let resolvedDir: string | null | undefined; // undefined = não tentou; null = não achou

function resolveLocalesDir(): string | null {
  if (resolvedDir !== undefined) return resolvedDir;
  for (const dir of localesDirCandidates()) {
    try {
      if (fs.existsSync(path.join(dir, 'pt-BR', 'landing.json'))) {
        resolvedDir = dir;
        return dir;
      }
    } catch {
      // ignora
    }
  }
  console.warn('[landingDefaults] nenhum diretório de locales encontrado — defaults vazios');
  resolvedDir = null;
  return null;
}

function loadBundle(locale: LandingLocale): Bundle {
  const cached = bundleCache.get(locale);
  if (cached) return cached;
  const dir = resolveLocalesDir();
  let bundle: Bundle = {};
  if (dir) {
    try {
      const raw = fs.readFileSync(path.join(dir, locale, 'landing.json'), 'utf8');
      bundle = JSON.parse(raw) as Bundle;
    } catch (err) {
      console.warn(`[landingDefaults] falha lendo ${locale}/landing.json:`, (err as Error).message);
    }
  }
  bundleCache.set(locale, bundle);
  return bundle;
}

/**
 * Default de uma key dotted (ex: "hero.headline_l1", "seo.title") no locale.
 * Cai pra pt-BR se a key não existir no locale pedido. String vazia se nada.
 */
export function getLandingDefault(locale: LandingLocale, key: string): string {
  const fromLocale = readDotted(loadBundle(locale), key);
  if (fromLocale) return fromLocale;
  if (locale !== 'pt-BR') {
    const fallback = readDotted(loadBundle('pt-BR'), key);
    if (fallback) return fallback;
  }
  return '';
}

function readDotted(bundle: Bundle, key: string): string {
  const v = key.split('.').reduce<unknown>((o, k) => {
    if (o && typeof o === 'object') return (o as Record<string, unknown>)[k];
    return undefined;
  }, bundle);
  return typeof v === 'string' ? v : '';
}

/** Pré-aquece o cache (opcional) — lê os 3 bundles. */
export function warmLandingDefaults(): void {
  for (const l of LANDING_LOCALES) loadBundle(l);
}
