/**
 * Resolução de locale — central pra i18n.
 *
 * **Convenção de URL** — o idioma NÃO aparece na URL. URLs ficam puras:
 *
 *   /servers          → mesma URL pros 3 idiomas
 *   /admin/users      → idem
 *
 * O locale ativo é puro estado client-side: localStorage > pref do user
 * (server-side, vem via /me/preferences) > navigator.language > default.
 * Trade-off consciente: perde sinal de idioma pra SEO via URL, mas o app
 * inteiro é atrás de auth — as únicas páginas indexáveis (landing/login/
 * signup) carregam hreflang no <head> apontando pra mesma URL com
 * `Accept-Language` diferente (Google entende).
 *
 * Links legados (`/pt-br/...`, `/en/...`, `/es/...`) continuam funcionando:
 * o `main.tsx` detecta o prefixo, ativa o idioma indicado, e reescreve a
 * URL pra forma canônica via `replaceState` no bootstrap.
 *
 * Detecção de locale inicial (ordem de prioridade):
 *   1. Prefixo legado da URL (compat — depois reescrita)
 *   2. localStorage `scenter:locale`
 *   3. `navigator.language` (best match — ver `matchLocale`)
 *   4. DEFAULT_LOCALE (pt-BR)
 *
 * O locale interno (e o que vai pro i18next) é em BCP-47 case-sensitive
 * (`pt-BR`, `en`, `es`).
 */

/**
 * Metadados de um idioma: vêm de `src/locales/<código>/_meta.json`.
 * Adicionar um idioma = criar a pasta com esse arquivo + os JSONs de
 * tradução. Nada mais precisa ser registrado em código (ver
 * docs/TRANSLATING.md).
 */
export interface LocaleMeta {
  /** Nome do idioma escrito nele mesmo (aparece no seletor). */
  name: string;
  /** Nome em inglês (usado em prompts de IA e documentação). */
  englishName?: string;
  flag?: string;
  /** Direção do texto. Default `ltr`. */
  dir?: 'ltr' | 'rtl';
  /** Tag BCP-47 completa pra formatar datas/números (ex: `en-US`). */
  intl?: string;
  /** Valor de `og:locale` (ex: `en_US`). */
  og?: string;
}

const metaModules = import.meta.glob<LocaleMeta>('@/locales/*/_meta.json', {
  eager: true,
  import: 'default',
});

/** Idioma de origem: toda key nasce aqui. */
export const DEFAULT_LOCALE = 'pt-BR';
/** Idioma usado quando uma tradução ainda não tem a key. */
export const FALLBACK_LOCALE = 'en';

export const LOCALE_META: Record<string, LocaleMeta> = {};
for (const [file, meta] of Object.entries(metaModules)) {
  const code = /\/locales\/([^/]+)\/_meta\.json$/.exec(file)?.[1];
  if (code) LOCALE_META[code] = meta;
}

/** Idiomas disponíveis: descobertos pelas pastas em `src/locales/`. */
export const LOCALES: readonly string[] = Object.keys(LOCALE_META).sort((a, b) => {
  // Origem primeiro, depois o fallback, depois ordem alfabética.
  const rank = (c: string) => (c === DEFAULT_LOCALE ? 0 : c === FALLBACK_LOCALE ? 1 : 2);
  return rank(a) - rank(b) || a.localeCompare(b);
});
export type Locale = string;

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && value in LOCALE_META;
}

const STORAGE_KEY = 'scenter:locale';

/** Locales legíveis pra UI (LanguageSwitcher). */
export const LOCALE_LABELS: Record<Locale, { native: string; flag: string }> = Object.fromEntries(
  LOCALES.map((code) => [
    code,
    { native: LOCALE_META[code]!.name, flag: LOCALE_META[code]!.flag ?? '🌐' },
  ]),
);

/** Tag BCP-47 pra `Intl`/`toLocaleString` do idioma (ex: `en` → `en-US`). */
export function intlTag(locale: Locale): string {
  return LOCALE_META[locale]?.intl ?? locale;
}

/** Valor de `og:locale` do idioma (ex: `en` → `en_US`). */
export function ogLocale(locale: Locale): string {
  return LOCALE_META[locale]?.og ?? locale.replace('-', '_');
}

/**
 * Prefixos LEGADOS aceitos pra compat de links antigos (compartilhados,
 * indexados pelo Google na fase anterior, etc.). O `main.tsx` reescreve
 * pra URL canônica (sem prefixo) via replaceState — não quebra navegação.
 */
const LEGACY_URL_TO_LOCALE: Record<string, Locale> = Object.fromEntries(
  LOCALES.map((code) => [code.toLowerCase(), code]),
);

/**
 * Detecta prefixo de idioma LEGADO no início do pathname. Retorna o
 * locale identificado + o `rest` (path sem o prefixo) — caller usa pra
 * ativar o idioma E reescrever a URL.
 *
 * Pra URLs já canônicas (sem prefixo), retorna `locale: null` e o
 * pathname intacto.
 */
export function localeFromPath(pathname: string): {
  locale: Locale | null;
  rest: string;
} {
  const m = /^\/([a-z]{2}(?:-[a-z]{2})?)(\/.*)?$/.exec(pathname);
  if (!m) return { locale: null, rest: pathname || '/' };
  const seg = m[1]!.toLowerCase();
  const legacy = LEGACY_URL_TO_LOCALE[seg];
  if (legacy) return { locale: legacy, rest: m[2] ?? '/' };
  return { locale: null, rest: pathname || '/' };
}

/**
 * Identidade — o path interno JÁ é a URL final, idioma não aparece. Mantido
 * pra não ter que mexer em todos os call-sites do router; serve também de
 * gancho caso a gente reintroduza prefix no futuro.
 */
export function buildLocalePath(_locale: Locale, rest: string): string {
  return rest.startsWith('/') ? rest : `/${rest}`;
}

/**
 * Best-effort match de uma tag de idioma (navigator.language, preferência
 * salva) com os idiomas disponíveis:
 *   1. tag exata, sem diferenciar maiúsculas (`pt-br` → `pt-BR`)
 *   2. mesmo idioma base (`pt-PT` → `pt-BR`, `en-GB` → `en`, `es-AR` → `es`)
 */
export function matchLocale(lang: string): Locale | null {
  const lower = lang.toLowerCase();
  const exact = LOCALES.find((code) => code.toLowerCase() === lower);
  if (exact) return exact;
  const base = lower.split('-')[0];
  return (
    LOCALES.find((code) => code.toLowerCase() === base) ??
    LOCALES.find((code) => code.toLowerCase().split('-')[0] === base) ??
    null
  );
}

/**
 * Resolve locale inicial — chamado **uma vez** no bootstrap, antes do React
 * montar. Não depende do React, então pode ser usado dentro de i18n.init().
 */
export function detectInitialLocale(): Locale {
  // 1. Prefixo legado da URL (compat).
  if (typeof location !== 'undefined') {
    const { locale } = localeFromPath(location.pathname);
    if (locale) return locale;
  }
  // 2. localStorage.
  if (typeof localStorage !== 'undefined') {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (isLocale(stored)) return stored;
    } catch {
      // privacy mode / storage full — ignora
    }
  }
  // 3. navigator.language(s).
  if (typeof navigator !== 'undefined') {
    const candidates = [
      ...(Array.isArray(navigator.languages) ? navigator.languages : []),
      navigator.language,
    ].filter(Boolean);
    for (const c of candidates) {
      const m = matchLocale(c);
      if (m) return m;
    }
  }
  // 4. Default.
  return DEFAULT_LOCALE;
}

export function persistLocale(locale: Locale): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // ignora
  }
}

/**
 * Atualiza `<html lang>` + `<html dir>`. A direção vem do `_meta.json` do
 * idioma (`"dir": "rtl"` pra árabe/hebraico).
 */
export function applyHtmlLang(locale: Locale): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = locale;
  document.documentElement.dir = LOCALE_META[locale]?.dir ?? 'ltr';
}

/**
 * Injeta `<link rel="alternate" hreflang>` + canonical no <head>.
 *
 * Como a URL é a mesma pros 3 idiomas, as 3 tags hreflang apontam pra
 * MESMA URL — o Google entende isso como "o conteúdo é negociado por
 * `Accept-Language`" e pode mostrar a versão certa nos resultados de
 * busca por região. `x-default` idem.
 *
 * Roda sempre que a rota interna muda.
 */
export function applyHreflangTags(currentLocale: Locale, rest: string): void {
  if (typeof document === 'undefined') return;
  const head = document.head;
  head.querySelectorAll('link[data-i18n="hreflang"]').forEach((el) => el.remove());

  const origin = location.origin;
  const href = `${origin}${buildLocalePath(currentLocale, rest)}`;

  for (const loc of LOCALES) {
    const link = document.createElement('link');
    link.rel = 'alternate';
    link.hreflang = loc;
    link.href = href;
    link.setAttribute('data-i18n', 'hreflang');
    head.appendChild(link);
  }
  const xdefault = document.createElement('link');
  xdefault.rel = 'alternate';
  xdefault.hreflang = 'x-default';
  xdefault.href = href;
  xdefault.setAttribute('data-i18n', 'hreflang');
  head.appendChild(xdefault);

  let canonical = head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!canonical) {
    canonical = document.createElement('link');
    canonical.rel = 'canonical';
    head.appendChild(canonical);
  }
  canonical.href = href;
}
