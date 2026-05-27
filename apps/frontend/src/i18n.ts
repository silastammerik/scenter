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

// Locales estáticos — cada arquivo é um namespace.
import ptBRCommon from '@/locales/pt-BR/common.json';
import enCommon from '@/locales/en/common.json';
import esCommon from '@/locales/es/common.json';
import ptBRAuth from '@/locales/pt-BR/auth.json';
import enAuth from '@/locales/en/auth.json';
import esAuth from '@/locales/es/auth.json';
import ptBRLanding from '@/locales/pt-BR/landing.json';
import enLanding from '@/locales/en/landing.json';
import esLanding from '@/locales/es/landing.json';
import ptBRSettings from '@/locales/pt-BR/settings.json';
import enSettings from '@/locales/en/settings.json';
import esSettings from '@/locales/es/settings.json';
import ptBRDashboard from '@/locales/pt-BR/dashboard.json';
import enDashboard from '@/locales/en/dashboard.json';
import esDashboard from '@/locales/es/dashboard.json';
import ptBRServer from '@/locales/pt-BR/server.json';
import enServer from '@/locales/en/server.json';
import esServer from '@/locales/es/server.json';
import ptBRVulns from '@/locales/pt-BR/vulnerabilities.json';
import enVulns from '@/locales/en/vulnerabilities.json';
import esVulns from '@/locales/es/vulnerabilities.json';
import ptBRBackups from '@/locales/pt-BR/backups.json';
import enBackups from '@/locales/en/backups.json';
import esBackups from '@/locales/es/backups.json';
import ptBRHubs from '@/locales/pt-BR/hubs.json';
import enHubs from '@/locales/en/hubs.json';
import esHubs from '@/locales/es/hubs.json';
import ptBRHelp from '@/locales/pt-BR/help.json';
import enHelp from '@/locales/en/help.json';
import esHelp from '@/locales/es/help.json';
import ptBRAdmin from '@/locales/pt-BR/admin.json';
import enAdmin from '@/locales/en/admin.json';
import esAdmin from '@/locales/es/admin.json';

void i18n.use(initReactI18next).init({
  resources: {
    'pt-BR': { common: ptBRCommon, auth: ptBRAuth, landing: ptBRLanding, settings: ptBRSettings, dashboard: ptBRDashboard, server: ptBRServer, vulnerabilities: ptBRVulns, backups: ptBRBackups, hubs: ptBRHubs, help: ptBRHelp, admin: ptBRAdmin },
    en: { common: enCommon, auth: enAuth, landing: enLanding, settings: enSettings, dashboard: enDashboard, server: enServer, vulnerabilities: enVulns, backups: enBackups, hubs: enHubs, help: enHelp, admin: enAdmin },
    es: { common: esCommon, auth: esAuth, landing: esLanding, settings: esSettings, dashboard: esDashboard, server: esServer, vulnerabilities: esVulns, backups: esBackups, hubs: esHubs, help: esHelp, admin: esAdmin },
  },
  lng: detectInitialLocale(),
  fallbackLng: DEFAULT_LOCALE,
  // Lista canônica — `i18n.languages` reflete isso e o LanguageSwitcher itera.
  supportedLngs: LOCALES as unknown as string[],
  ns: ['common', 'auth', 'landing', 'settings', 'dashboard', 'server', 'vulnerabilities', 'backups', 'hubs', 'help', 'admin'],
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

export default i18n;
