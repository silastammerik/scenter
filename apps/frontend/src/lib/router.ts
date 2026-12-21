/**
 * Roteamento simples baseado no History API — zero dependências.
 *
 * Mapeia o estado de navegação do Dashboard (`section` + opcional
 * `serverId`/`tab`) em pathnames legíveis e linkáveis:
 *
 *   /                          → home
 *   /servers                   → lista de servidores
 *   /servers/new               → cadastrar servidor
 *   /servers/:id               → detalhe (aba padrão: overview)
 *   /servers/:id/:tab          → detalhe focando uma aba específica
 *   /security                  → visão consolidada de segurança
 *   /backups                   → backups
 *   /settings                  → configurações do usuário
 *   /admin/ai                  → admin AI
 *   /admin/system              → admin sistema
 *
 * Qualquer path desconhecido cai pra home.
 */
import { useCallback, useEffect, useState } from 'react';
import { applyHreflangTags, buildLocalePath, detectInitialLocale, localeFromPath, type Locale } from '@/lib/locale';
import { IS_SELF_HOSTED } from '@/lib/selfHosted';

/** Seções comerciais — inexistentes no build self-hosted (sem paywall). */
const COMMERCE_SECTIONS: ReadonlySet<string> = new Set([
  'billing',
  'invoices',
  'admin-plans',
  'admin-billing',
  'admin-finance',
]);

export type Route =
  | { section: 'home' }
  | { section: 'servers' }
  | { section: 'add' }
  | { section: 'detail'; serverId: string; tab?: string }
  | { section: 'activity'; activityId: string }
  | { section: 'security' }
  | { section: 'vulnerabilities' }
  | { section: 'monitoring' }
  | { section: 'alerts' }
  | { section: 'backups' }
  | { section: 'settings' }
  | { section: 'cve-policy' }
  | { section: 'billing' }
  | { section: 'invoices' }
  | { section: 'changelog' }
  | { section: 'roadmap' }
  | { section: 'help'; category?: string; topic?: string }
  | { section: 'tickets' }
  | { section: 'ticket-detail'; ticketId: string }
  | { section: 'admin-ai' }
  | { section: 'admin-tickets' }
  | { section: 'admin-system' }
  | { section: 'admin-email-logs' }
  | { section: 'admin-cve' }
  | { section: 'admin-users' }
  | { section: 'admin-plans' }
  | { section: 'admin-billing' }
  | { section: 'admin-finance' }
  | { section: 'admin-brand' }
  | { section: 'admin-smtp' }
  | { section: 'admin-google-oauth' }
  | { section: 'admin-proxy' }
  | { section: 'admin-object-storage' }
  | { section: 'admin-landing' }
  | { section: 'admin-overview' };

const SIMPLE_PATHS: Record<string, Route['section']> = {
  '/': 'home',
  '/servers': 'servers',
  '/security': 'security',
  '/vulnerabilities': 'vulnerabilities',
  '/monitoring': 'monitoring',
  '/alerts': 'alerts',
  '/backups': 'backups',
  '/settings': 'settings',
  '/cve-policy': 'cve-policy',
  '/billing': 'billing',
  '/invoices': 'invoices',
  '/changelog': 'changelog',
  '/roadmap': 'roadmap',
  '/help': 'help',
  '/help/tickets': 'tickets',
  '/admin/ai': 'admin-ai',
  '/admin/tickets': 'admin-tickets',
  '/admin/system': 'admin-system',
  '/admin/email-logs': 'admin-email-logs',
  '/admin/cve': 'admin-cve',
  '/admin/users': 'admin-users',
  '/admin/plans': 'admin-plans',
  '/admin/billing': 'admin-billing',
  '/admin/finance': 'admin-finance',
  '/admin/brand': 'admin-brand',
  '/admin/smtp': 'admin-smtp',
  '/admin/google-oauth': 'admin-google-oauth',
  '/admin/proxy': 'admin-proxy',
  '/admin/object-storage': 'admin-object-storage',
  '/admin/landing': 'admin-landing',
  '/admin/overview': 'admin-overview',
};

const SECTION_TO_PATH: Record<
  Exclude<Route['section'], 'detail' | 'add' | 'activity' | 'ticket-detail'>,
  string
> = {
  home: '/',
  servers: '/servers',
  security: '/security',
  vulnerabilities: '/vulnerabilities',
  monitoring: '/monitoring',
  alerts: '/alerts',
  backups: '/backups',
  settings: '/settings',
  'cve-policy': '/cve-policy',
  billing: '/billing',
  invoices: '/invoices',
  changelog: '/changelog',
  roadmap: '/roadmap',
  help: '/help',
  tickets: '/help/tickets',
  'admin-ai': '/admin/ai',
  'admin-tickets': '/admin/tickets',
  'admin-system': '/admin/system',
  'admin-email-logs': '/admin/email-logs',
  'admin-cve': '/admin/cve',
  'admin-users': '/admin/users',
  'admin-plans': '/admin/plans',
  'admin-billing': '/admin/billing',
  'admin-finance': '/admin/finance',
  'admin-brand': '/admin/brand',
  'admin-smtp': '/admin/smtp',
  'admin-google-oauth': '/admin/google-oauth',
  'admin-proxy': '/admin/proxy',
  'admin-object-storage': '/admin/object-storage',
  'admin-landing': '/admin/landing',
  'admin-overview': '/admin/overview',
};

/**
 * Estado de locale ATIVO — atualizado por `detectInitialLocale` no boot
 * e por `setActiveLocale` quando o usuário troca de idioma. Mantido fora
 * do React porque `buildPath` é uma função pura usada também em links
 * estáticos (`<a href>` em emails internos, etc.).
 */
let activeLocale: Locale = typeof window !== 'undefined' ? detectInitialLocale() : 'pt-BR';

export function getActiveLocale(): Locale {
  return activeLocale;
}

export function setActiveLocale(locale: Locale): void {
  activeLocale = locale;
}

export function parsePath(pathname: string): Route {
  // Strip prefixo de locale primeiro — `parsePath` só conhece rotas internas.
  const { rest } = localeFromPath(pathname);
  const clean = rest.replace(/\/+$/, '') || '/';
  if (clean === '/servers/new') return { section: 'add' };

  // /servers/:publicId/:tab?  — publicId é cuid (alfanumérico)
  const detail = /^\/servers\/([a-z0-9]+)(?:\/([a-z-]+))?$/i.exec(clean);
  if (detail) {
    return {
      section: 'detail',
      serverId: detail[1]!,
      tab: detail[2] || undefined,
    };
  }
  // /activities/:publicId
  const act = /^\/activities\/([a-z0-9]+)$/i.exec(clean);
  if (act) {
    return { section: 'activity', activityId: act[1]! };
  }
  // /help/tickets[/:publicId] — sistema de chamados (dentro da Ajuda).
  //   /help/tickets            → lista de chamados
  //   /help/tickets/:publicId  → detalhe de um chamado
  // Tratado ANTES do /help/:category genérico pra não cair como categoria.
  if (clean === '/help/tickets') return { section: 'tickets' };
  const ticketDetail = /^\/help\/tickets\/([a-z0-9]+)$/i.exec(clean);
  if (ticketDetail) {
    return { section: 'ticket-detail', ticketId: ticketDetail[1]! };
  }
  // /help/:category[/:topic] — Ajuda hierárquica.
  //   /help                       → índice
  //   /help/operacao              → categoria (lista de tópicos)
  //   /help/operacao/cpanel-upgrade → página de tópico
  const helpRoute = /^\/help\/([a-z][a-z0-9-]*)(?:\/([a-z][a-z0-9-]*))?$/i.exec(clean);
  if (helpRoute) {
    return {
      section: 'help',
      category: helpRoute[1]!,
      topic: helpRoute[2] || undefined,
    };
  }

  const sec = SIMPLE_PATHS[clean];
  if (sec) {
    // Self-hosted: rotas comerciais não existem nesse build — cai em home
    // (mesmo comportamento de path desconhecido).
    if (IS_SELF_HOSTED && COMMERCE_SECTIONS.has(sec)) return { section: 'home' };
    return { section: sec } as Route;
  }
  return { section: 'home' };
}

/**
 * Constrói o pathname **interno** (sem prefixo de locale) — usado quando
 * comparamos rotas ou em testes. Pra link real do browser, use `buildPath`
 * que prepende o locale ativo.
 */
function buildInternalPath(r: Route): string {
  switch (r.section) {
    case 'add':
      return '/servers/new';
    case 'detail':
      return `/servers/${r.serverId}${r.tab ? `/${r.tab}` : ''}`;
    case 'activity':
      return `/activities/${r.activityId}`;
    case 'help':
      if (!r.category) return '/help';
      return r.topic ? `/help/${r.category}/${r.topic}` : `/help/${r.category}`;
    case 'ticket-detail':
      return `/help/tickets/${r.ticketId}`;
    default:
      return SECTION_TO_PATH[r.section];
  }
}

export function buildPath(r: Route): string {
  return buildLocalePath(activeLocale, buildInternalPath(r));
}

/**
 * Navegação GLOBAL pra componentes que não são donos do estado de rota do
 * Dashboard. Cada `useRouter()` mantém seu próprio estado, sincronizado só
 * por `popstate` — então chamar `navigate` de uma instância filha NÃO troca
 * a tela renderizada pelo Dashboard. Aqui a gente atualiza a URL e dispara
 * `popstate`, forçando TODAS as instâncias (inclusive a do Dashboard) a
 * re-lerem a rota. `hash` opcional (ex: "#new") segue pra URL.
 */
export function navigateGlobal(r: Route, hash = ''): void {
  if (typeof window === 'undefined') return;
  history.pushState(null, '', buildPath(r) + hash);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

/**
 * Hook que owna a rota atual e expõe `navigate()`. Sincroniza com o
 * History API: `pushState` ao navegar, `popstate` listener pra voltar.
 *
 * Uso:
 *   const { route, navigate } = useRouter();
 *   navigate({ section: 'detail', serverId: 42 });
 *   navigate({ section: 'detail', serverId: 42, tab: 'security' });
 */
export function useRouter(): {
  route: Route;
  navigate: (r: Route, opts?: { replace?: boolean }) => void;
} {
  const [route, setRoute] = useState<Route>(() =>
    typeof location !== 'undefined' ? parsePath(location.pathname) : { section: 'home' },
  );

  useEffect(() => {
    const onPop = () => setRoute(parsePath(location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((r: Route, opts?: { replace?: boolean }) => {
    const path = buildPath(r);
    if (typeof location !== 'undefined' && location.pathname !== path) {
      if (opts?.replace) history.replaceState(null, '', path);
      else history.pushState(null, '', path);
    }
    setRoute(r);
    // SEO: atualiza `<link rel="alternate" hreflang>` + canonical sempre
    // que a rota interna muda. Função é cheap (poucas tags), idempotente.
    if (typeof window !== 'undefined') {
      applyHreflangTags(activeLocale, buildInternalPath(r));
    }
  }, []);

  return { route, navigate };
}
