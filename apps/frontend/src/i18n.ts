/**
 * Setup do i18next — Fase 0 do plano de internacionalização.
 *
 * Decisões iniciais (a revisar conforme o projeto crescer):
 *
 * - **3 locales**: `pt-BR` (source-of-truth), `en` (en-US), `es` (es-419).
 * - **Carregamento estático**: importamos os JSONs direto (não lazy via
 *   http-backend). Bundle inicial cresce ~uma dezena de KB no início — depois
 *   que tivermos centenas de strings, migramos pra namespaces lazy.
 * - **Sem suspense**: `useSuspense: false` deixa o `useTranslation` retornar
 *   imediatamente. Caso uma key não exista ainda, retorna a própria key —
 *   evita modal de Suspense fallback piscando enquanto a app carrega.
 * - **Source-of-truth = pt-BR**: novos textos sempre entram primeiro em
 *   `pt-BR/<ns>.json`. Quando o CI detectar diff de keys, ele bloqueia merge
 *   até `en` e `es` casarem (próxima fase).
 *
 * `react-i18next` re-renderiza automaticamente os componentes que usam
 * `useTranslation` quando `i18n.changeLanguage(...)` é chamado.
 */

import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import { DEFAULT_LOCALE, detectInitialLocale, LOCALES } from '@/lib/locale';

// Namespaces EAGER — só os que as telas iniciais (landing/login/signup/install)
// usam. Os pesados do app (dashboard, server, settings, admin, etc.) são
// lazy-loaded com o chunk do Dashboard via `loadAppNamespaces` — tira ~200KB
// de JSON do bundle inicial da landing.
import ptBRCommon from '@/locales/pt-BR/common.json';
import enCommon from '@/locales/en/common.json';
import esCommon from '@/locales/es/common.json';
import ptBRAuth from '@/locales/pt-BR/auth.json';
import enAuth from '@/locales/en/auth.json';
import esAuth from '@/locales/es/auth.json';
import ptBRLanding from '@/locales/pt-BR/landing.json';
import enLanding from '@/locales/en/landing.json';
import esLanding from '@/locales/es/landing.json';

void i18n.use(initReactI18next).init({
  resources: {
    'pt-BR': { common: ptBRCommon, auth: ptBRAuth, landing: ptBRLanding },
    en: { common: enCommon, auth: enAuth, landing: enLanding },
    es: { common: esCommon, auth: esAuth, landing: esLanding },
  },
  lng: detectInitialLocale(),
  fallbackLng: DEFAULT_LOCALE,
  // Lista canônica — `i18n.languages` reflete isso e o LanguageSwitcher itera.
  supportedLngs: LOCALES as unknown as string[],
  ns: ['common', 'auth', 'landing', 'settings', 'dashboard', 'server', 'vulnerabilities', 'backups', 'hubs', 'help', 'admin', 'roadmap'],
  defaultNS: 'common',
  interpolation: {
    escapeValue: false, // React já escapa
  },
  react: {
    useSuspense: false,
  },
  // Em dev, falar alto sobre missing keys ajuda a pegar regressão antes do PR.
  saveMissing: false,
  debug: false,
});

// ── Namespaces do app (lazy) ────────────────────────────────────────────
// Carregados sob demanda (1 chunk por idioma) quando o usuário entra no app.
// Cada `app.ts` reexporta os JSONs pesados; o Vite gera um chunk separado.
const appBundleLoaders: Record<string, () => Promise<{ default: Record<string, Record<string, unknown>> }>> = {
  'pt-BR': () => import('@/locales/pt-BR/app'),
  en: () => import('@/locales/en/app'),
  es: () => import('@/locales/es/app'),
};

const loadedAppLocales = new Set<string>();

/** True se os namespaces do app já foram carregados pra esse locale. */
export function hasAppNamespaces(locale: string): boolean {
  return loadedAppLocales.has(locale);
}

/**
 * Carrega (uma vez por locale) os namespaces pesados do app e os registra no
 * i18next. Idempotente. Chamado junto do lazy import do Dashboard, e na troca
 * de idioma quando já estamos no app.
 */
export async function loadAppNamespaces(locale: string): Promise<void> {
  const loader = appBundleLoaders[locale] ?? appBundleLoaders[DEFAULT_LOCALE]!;
  const key = appBundleLoaders[locale] ? locale : DEFAULT_LOCALE;
  if (loadedAppLocales.has(key)) return;
  const mod = await loader();
  for (const [ns, resources] of Object.entries(mod.default)) {
    i18n.addResourceBundle(key, ns, resources, true, true);
  }
  loadedAppLocales.add(key);
}

export default i18n;
