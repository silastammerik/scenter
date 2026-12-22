// landingDefaults — lê os textos default da landing dos MESMOS landing.json
// do frontend (fonte única, versionada no git). O SSR do hero precisa do texto
// final = override(banco) ?? default(json), então o backend precisa dos defaults.
//
// A leitura do disco e o cache ficam em `lib/i18n.ts`.

import { FALLBACK_LOCALE, loadNamespace, SOURCE_LOCALE } from '@/lib/i18n';
import { landingLocales, type LandingLocale } from '@/lib/landingContent';

/**
 * Default de uma key dotted (ex: "hero.headline_l1", "seo.title") no locale.
 * Cai pra inglês e depois pt-BR se a key não existir no locale pedido. String
 * vazia se nada.
 */
export function getLandingDefault(locale: LandingLocale, key: string): string {
  for (const candidate of new Set([locale, FALLBACK_LOCALE, SOURCE_LOCALE])) {
    const found = readDotted(loadNamespace(candidate, 'landing'), key);
    if (found) return found;
  }
  return '';
}

function readDotted(bundle: Record<string, unknown>, key: string): string {
  const v = key.split('.').reduce<unknown>((o, k) => {
    if (o && typeof o === 'object') return (o as Record<string, unknown>)[k];
    return undefined;
  }, bundle);
  return typeof v === 'string' ? v : '';
}

/** Pré-aquece o cache (opcional) — lê os bundles de todos os idiomas. */
export function warmLandingDefaults(): void {
  for (const l of landingLocales()) loadNamespace(l, 'landing');
}
