/**
 * Setup do i18next.
 *
 * - **Idiomas descobertos pelas pastas**: cada pasta em `src/locales/<código>/`
 *   com um `_meta.json` vira um idioma. Cada `*.json` dentro dela é um
 *   namespace. Não há lista de idiomas nem de namespaces pra manter em código:
 *   adicionar um idioma é só criar a pasta (ver docs/TRANSLATING.md).
 * - **Origem = pt-BR**: toda key nasce em `pt-BR/<ns>.json`.
 * - **Fallback**: key ausente num idioma cai pra `en` e depois `pt-BR`. Isso
 *   permite que uma tradução da comunidade entre incompleta sem quebrar a tela.
 *   `pnpm i18n:check` lista o que falta em cada idioma.
 * - **Sem suspense**: `useSuspense: false` deixa o `useTranslation` retornar
 *   imediatamente.
 *
 * `react-i18next` re-renderiza automaticamente os componentes que usam
 * `useTranslation` quando `i18n.changeLanguage(...)` é chamado.
 */

import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import { DEFAULT_LOCALE, detectInitialLocale, FALLBACK_LOCALE, LOCALES } from '@/lib/locale';

type Bundle = Record<string, unknown>;

/** `…/locales/<locale>/<ns>.json` → [locale, ns]. */
function parseLocaleFile(file: string): [string, string] | null {
  const m = /\/locales\/([^/]+)\/([^/]+)\.json$/.exec(file);
  return m ? [m[1]!, m[2]!] : null;
}

// Namespaces EAGER — só os que as telas iniciais (landing/login/signup/install)
// usam. Entram no bundle inicial pra TODOS os idiomas (são pequenos).
const eagerModules = import.meta.glob<Bundle>('@/locales/*/{common,auth,landing}.json', {
  eager: true,
  import: 'default',
});

// Namespaces do APP — pesados, carregados sob demanda por idioma quando o
// usuário entra no app (`loadAppNamespaces`). O Vite gera um chunk por arquivo.
const lazyModules = import.meta.glob<Bundle>(
  // `backend-*.json` são textos só do backend (emails, erros da API): ficam fora.
  [
    '@/locales/*/*.json',
    '!@/locales/*/{common,auth,landing,_meta}.json',
    '!@/locales/*/backend-*.json',
  ],
  { import: 'default' },
);

const resources: Record<string, Record<string, Bundle>> = {};
const namespaces = new Set<string>();
for (const [file, bundle] of Object.entries(eagerModules)) {
  const parsed = parseLocaleFile(file);
  if (!parsed) continue;
  const [locale, ns] = parsed;
  (resources[locale] ??= {})[ns] = bundle;
  namespaces.add(ns);
}

const lazyByLocale: Record<string, Array<[ns: string, load: () => Promise<Bundle>]>> = {};
for (const [file, load] of Object.entries(lazyModules)) {
  const parsed = parseLocaleFile(file);
  if (!parsed) continue;
  const [locale, ns] = parsed;
  (lazyByLocale[locale] ??= []).push([ns, load]);
  namespaces.add(ns);
}

void i18n.use(initReactI18next).init({
  resources,
  lng: detectInitialLocale(),
  // Key ausente: tenta inglês, depois a origem (pt-BR).
  fallbackLng: [FALLBACK_LOCALE, DEFAULT_LOCALE],
  // Lista canônica — `i18n.languages` reflete isso e o LanguageSwitcher itera.
  supportedLngs: [...LOCALES],
  ns: [...namespaces],
  defaultNS: 'common',
  interpolation: {
    escapeValue: false, // React já escapa
  },
  react: {
    useSuspense: false,
  },
  saveMissing: false,
  debug: false,
});

const loadedAppLocales = new Set<string>();

/** True se os namespaces do app já foram carregados pra esse locale. */
export function hasAppNamespaces(locale: string): boolean {
  return loadedAppLocales.has(locale);
}

async function loadLocale(locale: string): Promise<void> {
  if (loadedAppLocales.has(locale)) return;
  const files = lazyByLocale[locale] ?? [];
  const bundles = await Promise.all(files.map(([, load]) => load()));
  files.forEach(([ns], i) => i18n.addResourceBundle(locale, ns, bundles[i]!, true, true));
  loadedAppLocales.add(locale);
}

/**
 * Carrega (uma vez por locale) os namespaces pesados do app e os registra no
 * i18next. Idempotente. Chamado junto do lazy import do Dashboard, e na troca
 * de idioma quando já estamos no app.
 *
 * Junto com o idioma pedido vêm os de fallback (inglês e pt-BR), pra que uma
 * tradução incompleta mostre o texto de fallback em vez da key crua.
 */
export async function loadAppNamespaces(locale: string): Promise<void> {
  const wanted = lazyByLocale[locale] ? locale : DEFAULT_LOCALE;
  await Promise.all([...new Set([wanted, FALLBACK_LOCALE, DEFAULT_LOCALE])].map(loadLocale));
}

export default i18n;
