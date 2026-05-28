import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { I } from '@/components/icons';
// PanelLogo é usado só dentro de ServerDetail agora.
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { NotificationsBell } from '@/components/NotificationsBell';
import {
  Btn,
  Card,
  HexMark,
  Kbd,
  ThemeToggle,
  Wordmark,
  type Theme,
} from '@/components/ui';
import { useAlerts, useFindingsSummary, useServers } from '@/hooks/useServers';
import { MONITORING_RULE_IDS } from '@repo/types';
import { api } from '@/lib/api';
import type {
  AIChatMessage,
  AIListModelsResult,
  AIProvider,
  AISettingsDTO,
  AISettingsUpdateInput,
  AITestResult,
  ObjectStorageSettingsDTO,
  ObjectStorageSettingsUpdateInput,
  ObjectStorageTestResult,
  ProxySettingsDTO,
  ProxySettingsUpdateInput,
  ProxyTestResult,
  SystemSettingsUpdateInput,
} from '@repo/types';
import {
  ACCENT_PRESETS,
  FONT_PRESETS,
  applyBrand,
} from '@/lib/preferences';
import { useAuth } from '@/lib/AuthContext';
import type {
  ServerDTO,
  SmtpSettingsDTO,
  SystemSettingsDTO,
  UserPreferences,
} from '@repo/types';
import { useRouter, type Route } from '@/lib/router';
import { BillingScreen } from '@/components/BillingScreen';
import { EmailLogsScreen } from '@/components/EmailLogsScreen';
import { AdminUsersScreen } from '@/components/AdminUsersScreen';
import { AdminPlansScreen } from '@/components/AdminPlansScreen';
import { AdminBillingSettingsScreen } from '@/components/AdminBillingSettingsScreen';
// Server detail (orquestrador) + tabs + dialogs vivem todos em
// features/server-detail/ — Dashboard só faz dispatch pra ServerDetail.
// As tabs e dialogs são importadas internamente pelo ServerDetail.
import { ServerDetail } from '@/features/server-detail/ServerDetail';
import { AddServerScreen } from '@/features/server-detail/AddServerScreen';
import { HomeScreen } from '@/features/home/HomeScreen';
import { ServersListScreen } from '@/features/servers-list/ServersListScreen';
import { BackupsScreen } from '@/features/backups/BackupsScreen';
import { MonitoringScreen } from '@/features/monitoring/MonitoringScreen';
import { AlertsScreen } from '@/features/alerts/AlertsScreen';
import { SecurityScreen } from '@/features/security/SecurityScreen';
import { ActivityDetailScreen } from '@/features/activity-detail/ActivityDetailScreen';
import { SettingsScreen } from '@/features/settings/SettingsScreen';
import { HelpScreen } from '@/features/help/HelpScreen';
import { useBrowserAlertNotifications } from '@/hooks/useBrowserAlertNotifications';
import { useInactivityLogout } from '@/hooks/useInactivityLogout';
import { useToast } from '@/components/Toast';
import { Field } from '@/components/Field';
import { HelpLink } from '@/components/HelpLink';
// TerminalModal, SECURITY_STATUS_STYLES, securityFixes helpers viraram dep
// das tabs extraídas (Security/Updates) — removidos do scope do Dashboard.
import { CveSettingsScreen } from '@/components/CveSettingsScreen';
import { VulnerabilitiesScreen } from '@/components/VulnerabilitiesScreen';
import { useEntitlements } from '@/lib/EntitlementsContext';
import { PlanRibbon } from '@/components/FeatureGate';

export type DashboardSection =
  | 'home'
  | 'servers'
  | 'detail'
  | 'backups'
  | 'add'
  | 'accounts'
  | 'certs'
  | 'security'
  | 'vulnerabilities'
  | 'monitoring'
  | 'alerts'
  | 'help'
  | 'settings'
  | 'billing'
  | 'admin-ai'
  | 'admin-users'
  | 'admin-plans'
  | 'admin-system'
  | 'admin-brand'
  | 'admin-smtp'
  | 'admin-proxy'
  | 'admin-object-storage'
  | 'admin-email-logs'
  | 'admin-cve'
  | 'admin-billing'
  | 'admin-google-oauth'
  | 'activity';

interface SidebarItem {
  id: DashboardSection;
  label: string;
  icon: ReactNode;
  count?: number;
  badge?: 'ok' | 'warn';
  /** When set, only users whose role is in this list see the entry. */
  roles?: Array<'admin' | 'user'>;
  /** Optional indentation level for sub-items in the sidebar. */
  indent?: number;
  /** Section header (non-clickable). */
  header?: boolean;
  /** Feature code que destrava esse item. Sem isso = aberto a todos. */
  feature?: string;
  /**
   * Quando true, esconde o item da sidebar se o user não tem a
   * feature (ao invés de mostrar com o chip 🔒). Use pra entradas que
   * não fazem sentido nem visualmente no plano Free — ex: Backups,
   * onde a página inteira é uma coleção de dados que o agent só
   * coleta com addon.
   */
  hideWhenLocked?: boolean;
}

function Sidebar({
  section,
  setSection,
  collapsed,
  setCollapsed,
  onLanding,
  serversCount,
  vulnsCount,
  hardeningCount,
  monitoringAlertsCount,
  mobileOpen,
  onMobileClose,
}: {
  section: DashboardSection;
  setSection: (s: DashboardSection) => void;
  collapsed: boolean;
  setCollapsed: (v: boolean) => void;
  onLanding: () => void;
  serversCount: number;
  /** Total de CVE pendentes classificadas (crítica/alta/média/baixa). */
  vulnsCount: number;
  /** Soma fail+warn do audit de hardening em todos os servers. */
  hardeningCount: number;
  /** Total de alertas de monitoramento (recursos + disponibilidade) abertos. */
  monitoringAlertsCount: number;
  /**
   * Estado do drawer mobile (≤ md). No desktop a sidebar sempre aparece;
   * no mobile fica escondida por default e abre via hamburger no TopBar.
   */
  mobileOpen: boolean;
  /** Fecha o drawer mobile — chamado ao clicar em item ou no overlay. */
  onMobileClose: () => void;
}) {
  const { t } = useTranslation('dashboard');
  const { user } = useAuth();
  const { has, data: entitlements } = useEntitlements();

  // Card de plano no rodapé do sidebar — usa o `EntitlementsDTO` real do
  // workspace logado (nome do plano + limite de servidores). Quando o
  // plano não tem limite (founder, custom com `*`), mostra "ilimitado"
  // e omite a barra de progresso.
  const planName = entitlements?.plan.name ?? '—';
  const planMax = entitlements?.plan.maxServers ?? null;
  const planUsed = serversCount;
  const planPct = planMax && planMax > 0 ? Math.min(100, Math.round((planUsed / planMax) * 100)) : 0;
  // Cor da barra escala de âmbar (saudável) → vermelho (quase no limite).
  const planBarColor =
    planMax == null
      ? 'bg-emerald-400/70'
      : planPct >= 95
        ? 'bg-rose-400'
        : planPct >= 80
          ? 'bg-amber-400/80'
          : 'bg-emerald-400/70';
  const planDotColor =
    planMax == null
      ? 'bg-emerald-400'
      : planPct >= 95
        ? 'bg-rose-400'
        : planPct >= 80
          ? 'bg-amber-400'
          : 'bg-emerald-400';
  const items: SidebarItem[] = [
    { id: 'home', label: t('nav.home'), icon: <I.Dashboard size={15} /> },
    { id: 'servers', label: t('nav.servers'), icon: <I.Server size={15} />, count: serversCount },
    { id: 'backups', label: t('nav.backups'), icon: <I.CloudUp size={15} />, badge: 'ok', feature: 'backups.read', hideWhenLocked: true },
    { id: 'vulnerabilities', label: t('nav.vulnerabilities'), icon: <I.Shield size={15} />, count: vulnsCount, feature: 'security.read' },
    { id: 'security', label: t('nav.security'), icon: <I.Lock size={15} />, count: hardeningCount, feature: 'security.read' },
    { id: 'monitoring', label: t('nav.monitoring'), icon: <I.Activity size={15} />, feature: 'monitoring.probes' },
    { id: 'alerts', label: t('nav.alerts'), icon: <I.Bell size={15} />, count: monitoringAlertsCount, feature: 'monitoring.probes' },
    { id: 'settings', label: t('nav.settings'), icon: <I.Settings size={15} /> },
    { id: 'billing', label: t('nav.billing'), icon: <I.CreditCard size={15} /> },
    { id: 'help', label: t('nav.help'), icon: <I.Sparkles size={15} /> },
    // ── Administration (admin-only) ───────────────────────────────
    { id: 'home', label: t('nav.admin'), icon: <I.Shield size={15} />, header: true, roles: ['admin'] },
    { id: 'admin-users', label: t('nav.admin_users'), icon: <I.Users size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-plans', label: t('nav.admin_plans'), icon: <I.CreditCard size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-billing', label: t('nav.admin_billing'), icon: <I.CreditCard size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-ai', label: t('nav.admin_ai'), icon: <I.Sparkles size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-brand', label: t('nav.admin_brand'), icon: <I.Sun size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-smtp', label: t('nav.admin_smtp'), icon: <I.Bell size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-google-oauth', label: t('nav.admin_google_oauth', { defaultValue: 'Login Google' }), icon: <I.Lock size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-proxy', label: t('nav.admin_proxy'), icon: <I.External size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-object-storage', label: t('nav.admin_object_storage'), icon: <I.Database size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-email-logs', label: t('nav.admin_email_logs'), icon: <I.Bell size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-cve', label: t('nav.admin_cve'), icon: <I.Shield size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-system', label: t('nav.admin_system'), icon: <I.Settings size={15} />, indent: 1, roles: ['admin'] },
  ];
  // Largura: mobile sempre 240px (drawer); desktop colapsa entre 56/212.
  const desktopW = collapsed ? 'md:w-14' : 'md:w-[212px]';
  // Mobile: drawer fixo `inset-y-0 left-0` que entra com translate-x.
  // Desktop (`md:`): vira coluna estática do flex layout.
  const mobileTransform = mobileOpen ? 'translate-x-0' : '-translate-x-full';
  return (
    <>
      {/* Overlay mobile pra fechar tocando fora */}
      {mobileOpen && (
        <button
          type="button"
          aria-label={t('sidebar.close_mobile_aria')}
          onClick={onMobileClose}
          className="fixed inset-0 z-30 bg-black/50 md:hidden"
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-[240px] ${mobileTransform} transition-transform md:static md:translate-x-0 ${desktopW} shrink-0 border-r hairline flex flex-col surface-2 md:transition-all`}
      >
      <div className={`h-12 flex items-center ${collapsed ? 'md:justify-center' : 'px-3'} border-b hairline`}>
        {collapsed ? (
          <>
            {/* No desktop colapsado, mostra hex; no mobile sempre tem texto. */}
            <button
              type="button"
              onClick={onLanding}
              aria-label={t('sidebar.home_aria')}
              className="hidden md:block"
            >
              <HexMark size={22} />
            </button>
            <div className="flex md:hidden items-center gap-2 flex-1">
              <button type="button" onClick={onLanding} className="flex items-center gap-2 hover:opacity-80">
                <Wordmark size="sm" />
              </button>
              <button
                type="button"
                onClick={onMobileClose}
                aria-label={t('sidebar.close_mobile_aria')}
                className="ml-auto w-6 h-6 grid place-items-center rounded hover:bg-white/[.05] text-zinc-500"
              >
                <I.X size={14} />
              </button>
            </div>
          </>
        ) : (
          <div className="flex items-center gap-2 flex-1">
            <button type="button" onClick={onLanding} className="flex items-center gap-2 hover:opacity-80">
              <Wordmark size="sm" />
            </button>
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              className="ml-auto w-6 h-6 grid place-items-center rounded hover:bg-white/[.05] text-zinc-500 hidden md:grid"
              aria-label={t('sidebar.collapse')}
            >
              <I.ChevronL size={13} />
            </button>
            <button
              type="button"
              onClick={onMobileClose}
              aria-label={t('sidebar.close_mobile_aria')}
              className="ml-auto w-6 h-6 grid place-items-center rounded hover:bg-white/[.05] text-zinc-500 md:hidden"
            >
              <I.X size={14} />
            </button>
          </div>
        )}
      </div>

      <nav className="flex-1 p-2 space-y-0.5">
        {items
          .filter((it) => !it.roles || (user?.role && it.roles.includes(user.role)))
          .filter((it) => !(it.hideWhenLocked && it.feature && !has(it.feature)))
          .map((it, idx) => {
            // Header rows are non-interactive separators with a tiny label.
            if (it.header) {
              if (collapsed) {
                return <div key={`hdr-${idx}`} className="my-2 border-t hairline" />;
              }
              return (
                <div
                  key={`hdr-${idx}`}
                  className="mt-3 mb-1 px-2 text-[10px] uppercase tracking-wider text-zinc-500 font-mono flex items-center gap-2"
                >
                  <span className="shrink-0">{it.icon}</span>
                  <span>{it.label}</span>
                </div>
              );
            }
            const active = section === it.id;
            const indentPx = (it.indent ?? 0) * 14;
            // Item bloqueado quando exige feature que o plano não tem.
            // Não escondemos: deixa o user ver o que falta + clicar pra
            // ir pra /billing. Hide-vs-show é dor de cabeça com user
            // descobrindo features só após upgrade.
            const locked = !!it.feature && !has(it.feature);
            return (
              <button
                key={`${it.id}-${idx}`}
                type="button"
                onClick={() => (locked ? setSection('billing') : setSection(it.id))}
                style={!collapsed ? { paddingLeft: 8 + indentPx } : undefined}
                title={locked ? t('sidebar.locked_tooltip') : undefined}
                className={`w-full h-8 flex items-center gap-2.5 px-2 rounded-md text-[13px] transition-colors ${
                  active
                    ? 'text-[color:var(--accent)] bg-[color:var(--accent-soft)]'
                    : locked
                      ? 'text-zinc-500 hover:text-zinc-300 hover:bg-white/[.03]'
                      : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[.04]'
                }`}
              >
                <span className="shrink-0">{it.icon}</span>
                {!collapsed && (
                  <>
                    <span className="flex-1 text-left">{it.label}</span>
                    {locked && (
                      <span className="text-[9.5px] font-mono text-amber-300/80" title={t('sidebar.locked_short')}>
                        🔒
                      </span>
                    )}
                    {!locked && it.count != null && <span className="font-mono text-[10.5px] text-zinc-500">{it.count}</span>}
                    {!locked && it.badge === 'warn' && <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />}
                    {!locked && it.badge === 'ok' && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />}
                  </>
                )}
              </button>
            );
          })}
      </nav>

      {collapsed && (
        <div className="p-2 border-t hairline">
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            className="w-full h-8 grid place-items-center rounded hover:bg-white/[.05] text-zinc-500"
            aria-label={t('sidebar.expand')}
          >
            <I.ChevronR size={13} />
          </button>
        </div>
      )}

      {!collapsed && (
        <div className="p-3 border-t hairline">
          <button
            type="button"
            onClick={() => setSection('billing')}
            className="w-full text-left rounded-md border hairline p-3 bg-white/[.02] hover:bg-white/[.04] transition-colors"
            title={t('sidebar.plan_label', { plan: planName })}
          >
            <div className="flex items-center gap-2 text-[12px] mb-1">
              <span className={`w-1.5 h-1.5 rounded-full ${planDotColor}`} />
              <span className="text-zinc-200 truncate">
                {t('sidebar.plan_label', { plan: planName })}
              </span>
            </div>
            <div className="text-[11px] text-zinc-500 tabnum">
              {planMax == null
                ? t('sidebar.plan_usage_unlimited', { used: planUsed })
                : t('sidebar.plan_usage', { used: planUsed, quota: planMax })}
            </div>
            {planMax != null && (
              <div className="mt-2 h-1 rounded-full bg-white/[.06] overflow-hidden">
                <div className={`h-full ${planBarColor}`} style={{ width: `${planPct}%` }} />
              </div>
            )}
          </button>
        </div>
      )}
      </aside>
    </>
  );
}

function TopBar({
  theme,
  setTheme,
  onLanding,
  liveConnected,
  onMobileMenuOpen,
}: {
  theme: Theme;
  setTheme: (t: Theme) => void;
  onLanding: () => void;
  liveConnected: boolean;
  /** Abre o drawer da sidebar no mobile — botão hamburger só aparece < md. */
  onMobileMenuOpen: () => void;
}) {
  const { t } = useTranslation('dashboard');
  const { user, logout } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);

  // Build initials from name (first 2 words). Falls back to first 2 chars of
  // email if name is empty.
  const initials = useMemo(() => {
    if (!user) return '··';
    const parts = user.name.trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
    if (parts.length === 1 && parts[0]) return parts[0].slice(0, 2).toUpperCase();
    return user.email.slice(0, 2).toUpperCase();
  }, [user]);

  return (
    <header className="h-12 border-b hairline px-2 md:px-3 flex items-center gap-2 md:gap-3 surface-2 relative">
      {/* Hamburger mobile — abre a sidebar como drawer. Escondido em desktop
          (sidebar lá já é estática). */}
      <button
        type="button"
        onClick={onMobileMenuOpen}
        className="md:hidden w-8 h-8 grid place-items-center rounded hover:bg-white/[.05] text-zinc-400 shrink-0"
        aria-label={t('topbar.menu_aria')}
      >
        <I.Menu size={16} />
      </button>
      {/* Logo no TopBar — visível APENAS em mobile, porque a sidebar (que
          tem o logo) fica escondida atrás do hamburger. Em desktop a
          sidebar já mostra o logo no topo, então aqui fica oculto pra
          não duplicar. Clique no logo volta pro landing — UX consistente
          com o resto da web (clique no logo = home). */}
      <button
        type="button"
        onClick={onLanding}
        className="md:hidden flex items-center hover:opacity-80 shrink-0"
        aria-label={t('topbar.home_aria')}
      >
        <Wordmark size="sm" />
      </button>
      {/* Search bar — full em desktop, só ícone em mobile pra economizar espaço. */}
      <div className="ml-2 flex-1 max-w-[520px] hidden sm:block">
        <div className="h-8 flex items-center gap-2 px-2.5 rounded-md border hairline bg-white/[.02] text-[13px] text-zinc-400">
          <I.Search size={13} />
          <span className="flex-1 truncate">{t('topbar.search_placeholder')}</span>
          <Kbd>⌘</Kbd>
          <Kbd>K</Kbd>
        </div>
      </div>
      <div className="ml-auto flex items-center gap-1.5 md:gap-2">
        <div
          className={`hidden md:inline-flex items-center gap-1.5 px-2 h-7 rounded-md border hairline text-[11px] font-mono ${
            liveConnected ? 'text-emerald-300' : 'text-zinc-500'
          }`}
          title={liveConnected ? t('topbar.live_on_tooltip') : t('topbar.live_off_tooltip')}
        >
          <span
            className={`inline-block w-1.5 h-1.5 rounded-full ${
              liveConnected ? 'bg-emerald-400 pulse-ok' : 'bg-zinc-600'
            }`}
          />
          {liveConnected ? t('topbar.live_on') : t('topbar.live_off')}
        </div>
        <NotificationsBell />
        <LanguageSwitcher />
        <ThemeToggle theme={theme} setTheme={setTheme} />
        <div className="ml-1 pl-2 border-l hairline h-6 flex items-center">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            className="flex items-center gap-2 hover:opacity-80"
          >
            {user?.avatarUrl ? (
              <img
                src={user.avatarUrl}
                alt={user.name}
                className="w-7 h-7 rounded-full object-cover"
                referrerPolicy="no-referrer"
                onError={(e) => {
                  // Avatar do Google às vezes recusa hotlink (403). Esconde a
                  // imagem e deixa o fallback de iniciais aparecer.
                  e.currentTarget.style.display = 'none';
                  const fallback = e.currentTarget.nextElementSibling as HTMLElement | null;
                  if (fallback) fallback.style.display = 'grid';
                }}
              />
            ) : null}
            <div
              className="w-7 h-7 rounded-full grid place-items-center text-[11px] font-mono text-zinc-200"
              style={{
                background: 'linear-gradient(135deg, var(--accent), var(--accent-2))',
                display: user?.avatarUrl ? 'none' : 'grid',
              }}
            >
              {initials}
            </div>
            <div className="hidden md:block leading-tight text-left">
              <div className="text-[12px] text-zinc-200">{user?.name ?? '—'}</div>
              <div className="text-[10.5px] font-mono text-zinc-500">{user?.email ?? ''}</div>
            </div>
            <I.ChevronD size={12} className="text-zinc-500 hidden md:block" />
          </button>
        </div>
      </div>

      {menuOpen && (
        <>
          <button
            type="button"
            className="fixed inset-0 z-40 cursor-default"
            onClick={() => setMenuOpen(false)}
            aria-label={t('topbar.close_menu_aria')}
          />
          <div className="absolute top-12 right-3 z-50 w-56 rounded-md border hairline surface-1 shadow-xl py-1.5">
            <div className="px-3 py-2 border-b hairline">
              <div className="text-[12px] text-zinc-200 font-medium">{user?.name}</div>
              <div className="text-[10.5px] font-mono text-zinc-500 truncate">{user?.email}</div>
              <div className="text-[10px] font-mono text-zinc-500 mt-1">
                {t('topbar.user_role', { role: user?.role ?? '' })}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                void logout();
              }}
              className="w-full px-3 py-2 text-left text-[12.5px] text-zinc-300 hover:bg-white/[.04] hover:text-rose-300 transition-colors flex items-center gap-2"
            >
              <I.X size={12} /> {t('topbar.logout')}
            </button>
          </div>
        </>
      )}
    </header>
  );
}



// ActivityDetailScreen + ActivityContext + CpanelUpdateActivityCard extraídos
// em features/activity-detail/ActivityDetailScreen.tsx (slice #15).


// Presets de cron movidos pra dentro de cada Form (ProxyProbeForm, ScheduledShellForm)
// e traduzidos via i18n. Mantemos a constante removida pra evitar drift.


// SecurityScreen extraído em features/security/SecurityScreen.tsx (slice #15).



/**
 * Status do 1º heartbeat após cadastrar o servidor. Faz polling a cada 2s
 * em /api/servers/:id e mostra:
 *   • aguardando (cinza pulsante) — agent ainda não chegou
 *   • online (verde) — heartbeat recebido, mostra versão e idade
 *
 * Para de pollar assim que detecta `agent.installed && agent.online`.
 * Também escuta a stream SSE pra reagir instantaneamente caso o evento
 * `snapshot:created` chegue antes do próximo poll.
 */



// HelpScreen + family extraídos pra features/help/HelpScreen.tsx (slice #15).

// SettingsScreen + cards extraídos pra features/settings/SettingsScreen.tsx (slice #15).


const AI_PROVIDERS: Array<{
  id: AIProvider;
  name: string;
  needsKey: boolean;
  defaultBase: string;
  defaultModel: string;
  modelHint: string;
}> = [
  {
    id: 'ollama',
    name: 'Ollama (local)',
    needsKey: false,
    defaultBase: 'http://localhost:11434',
    defaultModel: 'llama3.1',
    modelHint: 'ex: llama3.1, llama3.2, qwen2.5, mistral, phi3',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    needsKey: true,
    defaultBase: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    modelHint: 'ex: gpt-4o, gpt-4o-mini, o1-mini',
  },
  {
    id: 'anthropic',
    name: 'Anthropic (Claude)',
    needsKey: true,
    defaultBase: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-haiku-4-5',
    modelHint: 'ex: claude-sonnet-4-5, claude-haiku-4-5, claude-opus-4-7',
  },
  {
    id: 'vllm',
    name: 'vLLM (self-hosted)',
    needsKey: false,
    defaultBase: 'http://localhost:8000/v1',
    defaultModel: '',
    modelHint: 'modelo carregado no servidor vLLM (ex: meta-llama/Llama-3.1-8B-Instruct)',
  },
];

/**
 * Tela admin "Sistema" — política de retenção de atividades (purge
 * automático horário). Os valores aqui são teto pra todos os usuários;
 * cada user pode opcionalmente pedir limites menores na própria tela
 * "Configurações".
 */
function SystemSettingsScreen() {
  const [settings, setSettings] = useState<SystemSettingsDTO | null>(null);
  const [days, setDays] = useState('');
  const [maxRows, setMaxRows] = useState('');
  const [pingCron, setPingCron] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [purging, setPurging] = useState(false);
  const [reapplying, setReapplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [purgeResult, setPurgeResult] = useState<{
    removedByAge: number;
    removedByCount: number;
  } | null>(null);
  const [reapplyResult, setReapplyResult] = useState<{
    updated: number;
    skipped: number;
    total: number;
  } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const s = await api.getSystemSettings();
      setSettings(s);
      setDays(String(s.activityRetentionDays));
      setMaxRows(String(s.activityRetentionMaxRows));
      setPingCron(s.defaultPingCronExpr);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setSaving(true);
    setError(null);
    setHint(null);
    try {
      const patch: SystemSettingsUpdateInput = {
        activityRetentionDays: Number.parseInt(days, 10),
        activityRetentionMaxRows: Number.parseInt(maxRows, 10),
        defaultPingCronExpr: pingCron.trim(),
      };
      if (
        !Number.isFinite(patch.activityRetentionDays) ||
        !Number.isFinite(patch.activityRetentionMaxRows)
      ) {
        throw new Error('valores precisam ser números inteiros');
      }
      if (!patch.defaultPingCronExpr) {
        throw new Error('cron do probe default obrigatório');
      }
      const s = await api.updateSystemSettings(patch);
      setSettings(s);
      setHint('configuração salva');
      setTimeout(() => setHint(null), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const purgeNow = async () => {
    if (!confirm('Disparar o purge agora? Isso vai apagar atividades fora da política de retenção.')) {
      return;
    }
    setPurging(true);
    setError(null);
    setPurgeResult(null);
    try {
      const r = await api.purgeActivities();
      setPurgeResult(r);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPurging(false);
    }
  };

  const reapplyDefaults = async () => {
    if (
      !confirm(
        'Reaplicar o cron atual em todos os probes default existentes?\n\nProbes que você renomeou ficam intactos.',
      )
    ) {
      return;
    }
    setReapplying(true);
    setError(null);
    setReapplyResult(null);
    try {
      const r = await api.reapplyDefaultProbes();
      setReapplyResult(r);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setReapplying(false);
    }
  };

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">carregando…</div>;
  }

  return (
    <div className="p-5 max-w-3xl mx-auto w-full space-y-4">
      <div>
        <h1 className="text-[22px] font-medium tracking-tight">Sistema</h1>
        <p className="text-[13px] text-zinc-500 mt-0.5">
          Configurações globais do sCenter. Esses valores valem como teto pra todos os usuários —
          cada um pode pedir limites menores na própria tela de Configurações.
        </p>
      </div>

      <Card className="p-5 space-y-4">
        <div>
          <h2 className="text-[15px] font-medium">Retenção de atividades</h2>
          <p className="text-[12.5px] text-zinc-500 mt-1 leading-relaxed">
            O job de purge roda a cada hora e apaga atividades fora dessa política. O critério é
            <em> qualquer um dos dois</em> ser ultrapassado: "mais antigo que X dias OU além de N linhas, o mais antigo cai".
          </p>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
              Manter pelos últimos
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={3650}
                value={days}
                onChange={(e) => setDays(e.target.value)}
                className="w-24 h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent tabnum"
              />
              <span className="text-[12.5px] text-zinc-400">dias</span>
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
              Máximo de eventos no banco
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={100}
                max={1_000_000}
                step={100}
                value={maxRows}
                onChange={(e) => setMaxRows(e.target.value)}
                className="w-32 h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent tabnum"
              />
              <span className="text-[12.5px] text-zinc-400">linhas</span>
            </div>
          </div>
        </div>

        {error && (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
            {error}
          </div>
        )}
        {purgeResult && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[12.5px] text-emerald-200 font-mono">
            purge concluído · {purgeResult.removedByAge} por idade + {purgeResult.removedByCount} por contagem
          </div>
        )}

        <div className="flex justify-between items-center pt-3 border-t hairline">
          <Btn variant="outline" size="md" onClick={() => void purgeNow()} disabled={purging || saving}>
            <I.Zap size={12} /> {purging ? 'Aplicando…' : 'Aplicar purge agora'}
          </Btn>
          <div className="flex items-center gap-3">
            {hint && <span className="text-[12px] text-emerald-300 font-mono">✓ {hint}</span>}
            <Btn variant="primary" size="md" onClick={() => void save()} disabled={saving || purging}>
              {saving ? 'Salvando…' : 'Salvar'}
            </Btn>
          </div>
        </div>

        {settings?.updatedAt && (
          <div className="text-[11px] text-zinc-500 font-mono pt-2 border-t hairline">
            última alteração {new Date(settings.updatedAt).toLocaleString('pt-BR')}
            {settings.updatedBy && (
              <> por <span className="text-zinc-300">{settings.updatedBy}</span></>
            )}
          </div>
        )}
      </Card>

      <Card className="p-5 space-y-4">
        <div>
          <h2 className="text-[15px] font-medium">Probe default de ping</h2>
          <p className="text-[12.5px] text-zinc-500 mt-1 leading-relaxed">
            Cron usado pelo probe HTTP criado automaticamente em cada servidor novo (aparece na
            página <span className="font-mono text-zinc-300">/monitoring</span>). Mudanças aqui
            valem só pros próximos servidores; pra propagar nos existentes use{' '}
            <strong>Reaplicar nos defaults</strong>.
          </p>
        </div>

        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
            Cron (5-field, UTC)
          </div>
          <input
            type="text"
            value={pingCron}
            onChange={(e) => setPingCron(e.target.value)}
            placeholder="* * * * *"
            className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent"
          />
          <div className="mt-1.5 flex flex-wrap gap-1">
            {[
              { label: 'A cada 1 min', expr: '* * * * *' },
              { label: 'A cada 2 min', expr: '*/2 * * * *' },
              { label: 'A cada 5 min', expr: '*/5 * * * *' },
              { label: 'A cada 15 min', expr: '*/15 * * * *' },
              { label: 'A cada hora', expr: '0 * * * *' },
            ].map((p) => (
              <button
                key={p.expr}
                type="button"
                onClick={() => setPingCron(p.expr)}
                className={`text-[11px] px-1.5 py-0.5 rounded border hairline hover:bg-white/[.05] ${
                  pingCron === p.expr ? 'bg-white/[.07] text-zinc-100' : 'text-zinc-300'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <p className="text-[11.5px] text-zinc-500 mt-2">
            <span className="text-amber-300">⚠</span> Probes a cada minuto geram{' '}
            <span className="font-mono">1440 linhas/dia/servidor</span> no banco. Retenção: 30 dias.
          </p>
        </div>

        {reapplyResult && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[12.5px] text-emerald-200 font-mono">
            reaplicado · {reapplyResult.updated} atualizados · {reapplyResult.skipped} já corretos
            ({reapplyResult.total} probes default no total)
          </div>
        )}

        <div className="flex justify-between items-center pt-3 border-t hairline">
          <Btn
            variant="outline"
            size="md"
            onClick={() => void reapplyDefaults()}
            disabled={reapplying || saving}
            title="Aplica o cron salvo nos probes default existentes (probes renomeados ficam intactos)"
          >
            <I.Refresh size={12} /> {reapplying ? 'Reaplicando…' : 'Reaplicar nos defaults'}
          </Btn>
        </div>
      </Card>
    </div>
  );
}

/**
 * Tela admin "Aparência" — branding global do sCenter. Define accent +
 * font usados em app.scenter.cloud E na landing. Usuários ainda podem
 * sobrescrever dark/light no settings deles (acessibilidade), mas a
 * cor de destaque e a fonte são uniformes no produto.
 */
function BrandSettingsScreen() {
  const [settings, setSettings] = useState<SystemSettingsDTO | null>(null);
  const [accent, setAccent] = useState('');
  const [font, setFont] = useState('');
  const [themeDefault, setThemeDefault] = useState<'dark' | 'light'>('dark');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const s = await api.getSystemSettings();
      setSettings(s);
      setAccent(s.brandAccent);
      setFont(s.brandFont);
      setThemeDefault(s.brandThemeDefault);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setSaving(true);
    setError(null);
    setHint(null);
    try {
      const s = await api.updateSystemSettings({
        brandAccent: accent,
        brandFont: font,
        brandThemeDefault: themeDefault,
      });
      setSettings(s);
      setHint('aparência salva — favicon e cores atualizados');
      // applyBrand aplica CSS vars + favicon + theme-color + atualiza
      // o cache local pra próxima visita não precisar refetch.
      applyBrand(s.brandAccent);
      try {
        localStorage.setItem(
          'scenter:brand:v1',
          JSON.stringify({ accent: s.brandAccent, at: Date.now() }),
        );
      } catch {
        /* ignore */
      }
      setTimeout(() => setHint(null), 4000);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">carregando…</div>;
  }

  const fontNames = Object.keys(FONT_PRESETS);

  return (
    <div className="p-5 max-w-3xl mx-auto w-full space-y-4">
      <div>
        <h1 className="text-[22px] font-medium tracking-tight">Aparência</h1>
        <p className="text-[13px] text-zinc-500 mt-0.5">
          Cor de destaque e fonte de título aplicadas em <span className="font-mono text-zinc-300">
          app.scenter.cloud</span> e na landing page pública.
        </p>
      </div>

      <Card className="p-5 space-y-5">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-2">
            Tema padrão (novos usuários)
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setThemeDefault('dark')}
              className={`flex-1 h-10 rounded-md border text-[13px] inline-flex items-center justify-center gap-2 transition-colors ${
                themeDefault === 'dark'
                  ? 'border-[color:var(--accent)]/50 bg-[color:var(--accent-soft)] text-zinc-100'
                  : 'hairline text-zinc-400 hover:bg-white/[.04]'
              }`}
            >
              <I.Moon size={14} /> Escuro
            </button>
            <button
              type="button"
              onClick={() => setThemeDefault('light')}
              className={`flex-1 h-10 rounded-md border text-[13px] inline-flex items-center justify-center gap-2 transition-colors ${
                themeDefault === 'light'
                  ? 'border-[color:var(--accent)]/50 bg-[color:var(--accent-soft)] text-zinc-100'
                  : 'hairline text-zinc-400 hover:bg-white/[.04]'
              }`}
            >
              <I.Sun size={14} /> Claro
            </button>
          </div>
        </div>

        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-2">
            Cor de destaque
          </div>
          <div className="grid grid-cols-5 gap-2 mb-3">
            {ACCENT_PRESETS.map((a) => {
              const selected = accent === a.hex;
              return (
                <button
                  key={a.hex}
                  type="button"
                  onClick={() => setAccent(a.hex)}
                  className={`relative h-12 rounded-md border transition-transform ${
                    selected ? 'scale-[1.03] ring-2 ring-white/40' : 'hairline hover:scale-[1.02]'
                  }`}
                  style={{ background: a.hex }}
                  aria-label={a.name}
                  title={a.name}
                >
                  {selected && (
                    <span className="absolute inset-0 grid place-items-center text-zinc-50">
                      <I.Check size={16} stroke={2.4} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {/* Free-form hex input pra cores fora dos presets. */}
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-zinc-500">hex customizado:</span>
            <input
              type="text"
              value={accent}
              onChange={(e) => setAccent(e.target.value)}
              maxLength={7}
              className="w-28 h-8 rounded-md border hairline bg-black/20 px-2 text-[12.5px] font-mono text-zinc-100 ring-accent"
              placeholder="#f97316"
            />
            <span
              className="w-8 h-8 rounded-md border hairline"
              style={{ background: /^#[0-9a-f]{6}$/i.test(accent) ? accent : '#777' }}
            />
          </div>
        </div>

        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-2">
            Fonte de título
          </div>
          <div className="grid grid-cols-3 gap-2">
            {fontNames.map((name) => {
              const preset = FONT_PRESETS[name];
              const selected = font === name;
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => setFont(name)}
                  className={`rounded-md border p-3 text-left transition-colors ${
                    selected
                      ? 'border-[color:var(--accent)]/50 bg-[color:var(--accent-soft)]'
                      : 'hairline hover:bg-white/[.04]'
                  }`}
                >
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                    {name}
                  </div>
                  <div
                    className="text-[22px] mt-0.5 text-zinc-100"
                    style={{
                      fontFamily: preset?.stack ?? 'inherit',
                      fontWeight: preset?.weight ?? 'inherit',
                      letterSpacing: preset?.tracking ?? 'normal',
                    }}
                  >
                    sCenter
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {error && (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
            {error}
          </div>
        )}

        <div className="flex justify-between items-center pt-3 border-t hairline">
          <span className="text-[11.5px] text-zinc-500 font-mono">
            aplica em <span className="text-zinc-300">app.scenter.cloud</span> + landing
          </span>
          <div className="flex items-center gap-3">
            {hint && <span className="text-[12px] text-emerald-300 font-mono">✓ {hint}</span>}
            <Btn variant="primary" size="md" onClick={() => void save()} disabled={saving}>
              {saving ? 'Salvando…' : 'Salvar'}
            </Btn>
          </div>
        </div>

        {settings?.updatedAt && (
          <div className="text-[11px] text-zinc-500 font-mono pt-2 border-t hairline">
            última alteração {new Date(settings.updatedAt).toLocaleString('pt-BR')}
            {settings.updatedBy && (
              <> por <span className="text-zinc-300">{settings.updatedBy}</span></>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

/**
 * Tela admin "SMTP" — credenciais do provider de email (mail.baby por
 * enquanto). Quando ativo, o sCenter pode disparar emails de alerta,
 * convites de workspace, welcome, etc.
 *
 * Por segurança: a API key fica only-write — o backend nunca devolve
 * o valor, só `hasApiKey: boolean`. Pra trocar é só re-digitar.
 */
function SmtpSettingsScreen() {
  const [settings, setSettings] = useState<SmtpSettingsDTO | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [fromEmail, setFromEmail] = useState('');
  const [fromName, setFromName] = useState('');
  const [active, setActive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testTo, setTestTo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    latencyMs: number;
    messageId?: string | null;
    error?: string;
  } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const s = await api.getSmtpSettings();
      setSettings(s);
      setBaseUrl(s.baseUrl ?? 'https://api.mailbaby.net');
      setFromEmail(s.fromEmail ?? '');
      setFromName(s.fromName ?? '');
      setActive(s.active);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setSaving(true);
    setError(null);
    setHint(null);
    try {
      const patch: {
        baseUrl?: string;
        fromEmail?: string;
        fromName?: string;
        active?: boolean;
        apiKey?: string;
      } = {
        baseUrl: baseUrl.trim() || undefined,
        fromEmail: fromEmail.trim() || undefined,
        fromName: fromName.trim() || undefined,
        active,
      };
      if (apiKey.trim()) patch.apiKey = apiKey.trim();
      const s = await api.updateSmtpSettings(patch);
      setSettings(s);
      setApiKey(''); // limpa o input após salvar (segurança)
      setHint('configuração salva');
      setTimeout(() => setHint(null), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const sendTest = async () => {
    if (!testTo.trim()) {
      setError('preencha o email de destino');
      return;
    }
    setTesting(true);
    setError(null);
    setTestResult(null);
    try {
      const r = await api.testSmtp({ toEmail: testTo.trim() });
      setTestResult(r);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">carregando…</div>;
  }

  return (
    <div className="p-5 max-w-3xl mx-auto w-full space-y-4">
      <div>
        <h1 className="text-[22px] font-medium tracking-tight">SMTP</h1>
        <p className="text-[13px] text-zinc-500 mt-0.5">
          Provider de email transacional. Usado pra notificações de alerta, convites e onboarding.
          Hoje suportamos{' '}
          <a
            href="https://www.mail.baby/apidoc.html"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[color:var(--accent)] hover:underline"
          >
            mail.baby
          </a>
          .
        </p>
      </div>

      <Card className="p-5 space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
              Provider
            </div>
            <select
              value={settings?.provider ?? 'mailbaby'}
              disabled
              className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] text-zinc-100 ring-accent"
            >
              <option value="mailbaby">mail.baby</option>
            </select>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
              Status
            </div>
            <label className="flex items-center gap-2 h-9 px-2.5 rounded-md border hairline bg-black/20">
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
                className="accent-[color:var(--accent)]"
              />
              <span className="text-[13px] text-zinc-200">
                {active ? 'Ativo · emails serão enviados' : 'Inativo · send() vira no-op'}
              </span>
            </label>
          </div>
        </div>

        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
            API key{' '}
            {settings?.hasApiKey && (
              <span className="text-emerald-400 normal-case tracking-normal">✓ configurada</span>
            )}
          </div>
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={settings?.hasApiKey ? '••••••••••••••• (deixe em branco pra não alterar)' : 'cole sua mail.baby API key'}
            className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 placeholder:text-zinc-600 ring-accent"
          />
          <div className="text-[11px] text-zinc-500 mt-1">
            Salva criptografada no banco · nunca devolvida pra UI
          </div>
        </div>

        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
            Base URL
          </div>
          <input
            type="text"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://api.mailbaby.net"
            className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 placeholder:text-zinc-600 ring-accent"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
              From email
            </div>
            <input
              type="email"
              value={fromEmail}
              onChange={(e) => setFromEmail(e.target.value)}
              placeholder="noreply@scenter.cloud"
              className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 placeholder:text-zinc-600 ring-accent"
            />
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
              From name
            </div>
            <input
              type="text"
              value={fromName}
              onChange={(e) => setFromName(e.target.value)}
              placeholder="sCenter"
              className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] text-zinc-100 placeholder:text-zinc-600 ring-accent"
            />
          </div>
        </div>

        {error && (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
            {error}
          </div>
        )}

        <div className="flex justify-end items-center gap-3 pt-3 border-t hairline">
          {hint && <span className="text-[12px] text-emerald-300 font-mono">✓ {hint}</span>}
          <Btn variant="primary" size="md" onClick={() => void save()} disabled={saving}>
            {saving ? 'Salvando…' : 'Salvar'}
          </Btn>
        </div>
      </Card>

      {/* Teste de envio */}
      <Card className="p-5 space-y-3">
        <div className="flex items-baseline justify-between">
          <h2 className="text-[15px] font-medium">Enviar teste</h2>
          <span className="text-[11.5px] text-zinc-500">
            confirma que credencial + from estão corretos
          </span>
        </div>
        <div className="flex gap-2">
          <input
            type="email"
            value={testTo}
            onChange={(e) => setTestTo(e.target.value)}
            placeholder="seu@email.com"
            className="flex-1 h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent"
          />
          <Btn
            variant="outline"
            size="md"
            onClick={() => void sendTest()}
            disabled={testing || !settings?.active || !settings?.hasApiKey}
          >
            <I.Zap size={12} /> {testing ? 'Enviando…' : 'Enviar teste'}
          </Btn>
        </div>
        {(!settings?.active || !settings?.hasApiKey) && (
          <div className="text-[11.5px] text-zinc-500">
            Salve uma API key e ative o provider antes de testar.
          </div>
        )}
        {testResult && (
          <div
            className={`rounded-md border px-3 py-2 text-[12.5px] font-mono ${
              testResult.ok
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
            }`}
          >
            {testResult.ok ? (
              <>
                ✓ enviado em {testResult.latencyMs}ms
                {testResult.messageId && (
                  <>
                    {' '}· id <span className="text-emerald-100">{testResult.messageId}</span>
                  </>
                )}
              </>
            ) : (
              <>✗ falhou: {testResult.error}</>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

/**
 * Mostra ao admin exatamente o que preencher no Google Cloud Console na
 * tela "Criar ID do cliente do OAuth". Lista origens JS (derivadas do
 * `window.location.origin` atual + URLs prod conhecidas) e explica que
 * o campo "URIs de redirecionamento" fica vazio — o fluxo GIS devolve
 * o ID token via callback no front, sem redirect.
 */
function GoogleOAuthUrlsHelp() {
  const [copied, setCopied] = useState<string | null>(null);
  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';

  // Origens canônicas de produção do sCenter + a origem atual (cobre dev local,
  // staging e qualquer URL custom). Dedup mantendo ordem.
  const candidates = [
    currentOrigin,
    'https://app.scenter.cloud',
    'https://scenter.cloud',
    'http://localhost:5173',
  ].filter(Boolean);
  const origins = Array.from(new Set(candidates));

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      // Browser bloqueou clipboard — ignora, user pode selecionar manual.
    }
  };

  return (
    <Card className="p-5 space-y-4">
      <div>
        <div className="text-[13px] font-medium text-zinc-100">
          O que preencher no Google Cloud Console
        </div>
        <div className="text-[12px] text-zinc-500 mt-0.5">
          Em <em>APIs &amp; Services → Credentials → Create OAuth client ID</em> → tipo{' '}
          <strong>Web application</strong>.
        </div>
      </div>

      <div>
        <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-2">
          Origens JavaScript autorizadas
        </div>
        <div className="space-y-1.5">
          {origins.map((origin) => (
            <div
              key={origin}
              className="flex items-center justify-between gap-2 rounded-md border hairline bg-black/20 px-2.5 py-1.5"
            >
              <code className="text-[12.5px] font-mono text-zinc-200 truncate">{origin}</code>
              <button
                type="button"
                onClick={() => copy(origin)}
                className="text-[11px] text-zinc-400 hover:text-zinc-100 font-mono shrink-0"
              >
                {copied === origin ? '✓ copiado' : 'copiar'}
              </button>
            </div>
          ))}
        </div>
        <div className="text-[11px] text-zinc-500 mt-2">
          Adicione cada uma como URI separada. Sem barra no final. Inclua a origem que você está
          usando agora ({currentOrigin || '—'}) e o domínio público do sCenter.
        </div>
      </div>

      <div>
        <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-2">
          URIs de redirecionamento autorizados
        </div>
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-200 font-mono">
          Deixe vazio. O fluxo "Sign in with Google" (GIS) que o sCenter usa devolve o ID token
          via callback JavaScript no próprio front — não há redirect server-side.
        </div>
      </div>
    </Card>
  );
}

/**
 * Tela admin pra configurar o "Sign in with Google" (GIS). Singleton
 * salvo em GoogleOAuthSettings no banco. O `clientId` NÃO é segredo —
 * vai pro HTML do front via /api/auth/google/config. Sem `clientSecret`
 * porque o fluxo GIS verifica o ID token só com o client_id como audience.
 */
function GoogleOAuthSettingsScreen() {
  const [clientId, setClientId] = useState('');
  const [active, setActive] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [updatedBy, setUpdatedBy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const s = await api.adminGetGoogleOAuth();
      setClientId(s.clientId ?? '');
      setActive(s.active);
      setUpdatedAt(s.updatedAt);
      setUpdatedBy(s.updatedBy);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setSaving(true);
    setError(null);
    setHint(null);
    try {
      const s = await api.adminUpdateGoogleOAuth({
        clientId: clientId.trim(),
        active,
      });
      setClientId(s.clientId ?? '');
      setActive(s.active);
      setUpdatedAt(s.updatedAt);
      setUpdatedBy(s.updatedBy);
      setHint('configuração salva');
      setTimeout(() => setHint(null), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">carregando…</div>;
  }

  return (
    <div className="p-5 max-w-3xl mx-auto w-full space-y-4">
      <div>
        <h1 className="text-[22px] font-medium tracking-tight">Login com Google</h1>
        <p className="text-[13px] text-zinc-500 mt-0.5">
          Habilita "Continuar com Google" nas telas de login e cadastro.
          Crie um OAuth 2.0 Client ID (tipo "Web application") no{' '}
          <a
            href="https://console.cloud.google.com/apis/credentials"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[color:var(--accent)] hover:underline"
          >
            Google Cloud Console
          </a>{' '}
          e cole abaixo. Os Authorized JavaScript Origins precisam incluir o domínio do sCenter (ex.{' '}
          <code className="text-zinc-300">https://app.scenter.cloud</code>).
        </p>
      </div>

      <GoogleOAuthUrlsHelp />

      <Card className="p-5 space-y-4">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">Status</div>
          <label className="flex items-center gap-2 h-9 px-2.5 rounded-md border hairline bg-black/20">
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="accent-[color:var(--accent)]"
            />
            <span className="text-[13px] text-zinc-200">
              {active ? 'Ativo · botão Google aparece no login' : 'Inativo · botão escondido'}
            </span>
          </label>
        </div>

        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
            OAuth Client ID
          </div>
          <input
            type="text"
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            placeholder="123456789-abc...xyz.apps.googleusercontent.com"
            className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 placeholder:text-zinc-600 ring-accent"
          />
          <div className="text-[11px] text-zinc-500 mt-1">
            Não é segredo — vai exposto no HTML do front (igual qualquer site que use GIS).
          </div>
        </div>

        {(updatedAt || updatedBy) && (
          <div className="text-[11px] text-zinc-500 font-mono">
            Atualizado {updatedAt ? new Date(updatedAt).toLocaleString() : '—'}
            {updatedBy ? ` por ${updatedBy}` : ''}
          </div>
        )}

        {error && (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
            {error}
          </div>
        )}
        {hint && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[12.5px] text-emerald-200 font-mono">
            {hint}
          </div>
        )}

        <div className="flex justify-end">
          <Btn variant="primary" onClick={save} disabled={saving}>
            {saving ? 'salvando…' : 'salvar'}
          </Btn>
        </div>
      </Card>
    </div>
  );
}

/**
 * Configuração de proxy outbound (HTTP ou SOCKS5). Usado pra fazer probes
 * externos — confirmar se um servidor responde "de fora", sem depender
 * do nosso IP de saída direto.
 *
 * Provider default = webshare. O usuário pega:
 *   • host (ex.: p.webshare.io)
 *   • port (ex.: 80 pra HTTP, 1080 pra SOCKS5)
 *   • username + password gerados pelo webshare
 *
 * Senha tratada como secret: response masca via `hasPassword: boolean`.
 * Pra trocar, o user redigita; pra limpar, manda string vazia.
 */
function ProxySettingsScreen() {
  const [settings, setSettings] = useState<ProxySettingsDTO | null>(null);
  const [protocol, setProtocol] = useState<'http' | 'socks5'>('http');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [active, setActive] = useState(false);
  const [provider, setProvider] = useState('webshare');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<ProxyTestResult | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const s = await api.getProxySettings();
      setSettings(s);
      setProtocol(s.protocol);
      setHost(s.host ?? '');
      setPort(s.port ? String(s.port) : '');
      setUsername(s.username ?? '');
      setActive(s.active);
      setProvider(s.provider);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setSaving(true);
    setError(null);
    setHint(null);
    try {
      const patch: ProxySettingsUpdateInput = {
        protocol,
        host: host.trim() || null,
        port: port.trim() ? Number.parseInt(port.trim(), 10) : null,
        username: username.trim() || null,
        active,
        provider: provider.trim() || 'webshare',
      };
      // Password: só envia se o user digitou algo (manter o existente quando
      // input está vazio). Pra limpar, o usuário tem o botão dedicado.
      if (password) patch.password = password;
      const s = await api.updateProxySettings(patch);
      setSettings(s);
      setPassword('');
      setHint('configuração salva');
      setTimeout(() => setHint(null), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const clearPassword = async () => {
    if (!window.confirm('Limpar a senha gravada? O proxy vai parar de autenticar.')) return;
    try {
      const s = await api.updateProxySettings({ password: '' });
      setSettings(s);
      setHint('senha limpa');
      setTimeout(() => setHint(null), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const runTest = async () => {
    setTesting(true);
    setError(null);
    setTestResult(null);
    try {
      // Testa com os valores ATUAIS do form (override). Assim o user pode
      // validar antes de salvar — evita ciclo "salvo errado → teste falha →
      // edita → salva → teste de novo".
      const ovHost = host.trim();
      const ovPort = port.trim() ? Number.parseInt(port.trim(), 10) : NaN;
      if (!ovHost || !Number.isFinite(ovPort)) {
        setError('preencha host e port pra testar');
        setTesting(false);
        return;
      }
      const r = await api.testProxy({
        override: {
          protocol,
          host: ovHost,
          port: ovPort,
          username: username.trim() || null,
          // Se digitou senha nova, usa ela. Senão, omite (backend usa a
          // gravada nesse caso via undefined). Mas com override sempre
          // passamos algo — então enviamos null se não houver password
          // nova. (Workaround: pra usar a gravada com host/port novos
          // antes de salvar, salve primeiro.)
          password: password || null,
        },
      });
      setTestResult(r);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">carregando…</div>;
  }

  return (
    <div className="p-5 max-w-3xl mx-auto w-full space-y-4">
      <div>
        <h1 className="text-[22px] font-medium tracking-tight flex items-center gap-2">
          Proxy outbound <HelpLink anchor="proxy" />
        </h1>
        <p className="text-[13px] text-zinc-500 mt-0.5">
          Tunel HTTP/SOCKS5 pra probes externos — testa se cada servidor responde "de fora",
          independente do IP de saída do sCenter. Usado pelo botão{' '}
          <span className="font-mono text-zinc-300">Ping via proxy</span> no detalhe do servidor.
          Provider padrão{' '}
          <a
            href="https://www.webshare.io/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[color:var(--accent)] hover:underline"
          >
            webshare.io
          </a>{' '}
          (compatível com qualquer proxy HTTP ou SOCKS5).
        </p>
      </div>

      <Card className="p-5 space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
              Protocolo
            </div>
            <select
              value={protocol}
              onChange={(e) => setProtocol(e.target.value as 'http' | 'socks5')}
              className="w-full rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            >
              <option value="http">HTTP (CONNECT)</option>
              <option value="socks5">SOCKS5</option>
            </select>
            <div className="text-[11px] text-zinc-500 mt-1 leading-relaxed">
              <span className="text-zinc-300">HTTP</span> é mais simples e funciona com qualquer
              alvo HTTPS. <span className="text-zinc-300">SOCKS5</span> também roteia DNS pelo
              proxy (mais "anônimo"), e suporta protocolos não-HTTP. Pra teste de ping de servidor
              HTTPS, os dois servem — escolha o que o webshare entregou.
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
              Provider tag
            </div>
            <input
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              placeholder="webshare"
              className="w-full rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
            <div className="text-[11px] text-zinc-500 mt-1">
              Só uma etiqueta — não afeta o roteamento.
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <div className="col-span-2">
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">Host</div>
            <input
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder={protocol === 'socks5' ? 'p.webshare.io' : 'p.webshare.io'}
              className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">Port</div>
            <input
              value={port}
              onChange={(e) => setPort(e.target.value)}
              placeholder={protocol === 'socks5' ? '1080' : '80'}
              className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">Username</div>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="usuário do webshare"
              className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1 flex items-center justify-between">
              <span>Password</span>
              {settings?.hasPassword && (
                <span className="text-emerald-400 normal-case tracking-normal text-[11.5px]">
                  ✓ senha gravada
                </span>
              )}
            </div>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={settings?.hasPassword ? '••••••••  (digite pra trocar)' : 'senha'}
              autoComplete="new-password"
              className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
            {settings?.hasPassword && (
              <button
                type="button"
                onClick={() => void clearPassword()}
                className="text-[11px] text-rose-300 hover:text-rose-200 mt-1"
              >
                limpar senha
              </button>
            )}
          </div>
        </div>

        <label className="flex items-center gap-2 text-[13px] text-zinc-200 pt-2">
          <input
            type="checkbox"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
          />
          <span>
            <span className="text-zinc-100">Proxy ativo</span>
            <span className="text-zinc-500 ml-2">
              — quando desligado, "Ping via proxy" devolve erro 503.
            </span>
          </span>
        </label>

        {error && (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-2 text-[12px] text-rose-200">
            {error}
          </div>
        )}
        {hint && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-2 text-[12px] text-emerald-200">
            {hint}
          </div>
        )}
        <div className="flex items-center justify-end gap-2 pt-2 border-t hairline">
          <Btn variant="outline" size="sm" disabled={testing || saving} onClick={() => void runTest()}>
            {testing ? 'Testando…' : 'Testar conexão'}
          </Btn>
          <Btn variant="primary" size="sm" disabled={saving} onClick={() => void save()}>
            {saving ? 'Salvando…' : 'Salvar configuração'}
          </Btn>
        </div>
      </Card>

      {testResult && (
        <Card
          className={`p-4 border ${
            testResult.ok
              ? 'border-emerald-500/30 bg-emerald-500/5'
              : 'border-rose-500/30 bg-rose-500/5'
          }`}
        >
          <div className="text-[13px] font-medium mb-2 flex items-center gap-2">
            <span
              className={`inline-block w-2 h-2 rounded-full ${
                testResult.ok ? 'bg-emerald-400' : 'bg-rose-400'
              }`}
            />
            {testResult.ok ? 'Proxy funcionando' : 'Proxy falhou'}
          </div>
          <dl className="grid grid-cols-[140px_1fr] gap-y-1 text-[12.5px] font-mono">
            <dt className="text-zinc-500">Latência</dt>
            <dd className="text-zinc-200">
              {testResult.latencyMs != null ? `${testResult.latencyMs} ms` : '—'}
            </dd>
            <dt className="text-zinc-500">HTTP status</dt>
            <dd className="text-zinc-200">{testResult.status ?? '—'}</dd>
            <dt className="text-zinc-500">IP visto</dt>
            <dd className="text-zinc-200">
              {testResult.observedRemoteIp ?? <span className="text-zinc-500">—</span>}
            </dd>
            {testResult.error && (
              <>
                <dt className="text-zinc-500">Erro</dt>
                <dd className="text-rose-200">{testResult.error}</dd>
              </>
            )}
          </dl>
          {testResult.observedRemoteIp && (
            <div className="text-[11.5px] text-zinc-500 mt-2 pt-2 border-t hairline">
              IP visto = endereço que o site alvo registrou como origem. Se for diferente do IP da
              sua VPS, o tráfego passou pelo proxy ✓.
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

/**
 * Configuração S3-compatível pra Object Storage. Default Magalu Cloud
 * (br-ne1.magaluobjects.com / region br-ne1 / path-style), mas aceita
 * qualquer provedor S3-compat — só trocar endpoint/region/provider tag.
 *
 * Secret tratado como secret: response masca via `hasSecret: boolean`.
 * Pra trocar redigita, pra limpar usa o botão dedicado.
 */
function ObjectStorageSettingsScreen() {
  const [settings, setSettings] = useState<ObjectStorageSettingsDTO | null>(null);
  const [provider, setProvider] = useState('magalu-cloud');
  const [endpoint, setEndpoint] = useState('');
  const [region, setRegion] = useState('');
  const [accessKey, setAccessKey] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [defaultBucket, setDefaultBucket] = useState('');
  const [pathStyle, setPathStyle] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<ObjectStorageTestResult | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const s = await api.getObjectStorageSettings();
      setSettings(s);
      setProvider(s.provider);
      setEndpoint(s.endpoint ?? '');
      setRegion(s.region ?? '');
      setAccessKey(s.accessKey ?? '');
      setDefaultBucket(s.defaultBucket ?? '');
      setPathStyle(s.pathStyle);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const presetMagaluNE = () => {
    setProvider('magalu-cloud');
    setEndpoint('https://br-ne1.magaluobjects.com');
    setRegion('br-ne1');
    setPathStyle(true);
  };
  const presetMagaluSE = () => {
    setProvider('magalu-cloud');
    setEndpoint('https://br-se1.magaluobjects.com');
    setRegion('br-se1');
    setPathStyle(true);
  };
  const presetAws = () => {
    setProvider('aws');
    setEndpoint('https://s3.us-east-1.amazonaws.com');
    setRegion('us-east-1');
    setPathStyle(false);
  };
  const presetB2 = () => {
    setProvider('backblaze-b2');
    setEndpoint('https://s3.us-west-002.backblazeb2.com');
    setRegion('us-west-002');
    setPathStyle(true);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    setHint(null);
    try {
      const patch: ObjectStorageSettingsUpdateInput = {
        provider: provider.trim() || 'magalu-cloud',
        endpoint: endpoint.trim() || null,
        region: region.trim() || null,
        accessKey: accessKey.trim() || null,
        defaultBucket: defaultBucket.trim() || null,
        pathStyle,
      };
      if (secretKey) patch.secretKey = secretKey;
      const s = await api.updateObjectStorageSettings(patch);
      setSettings(s);
      setSecretKey('');
      setHint('configuração salva');
      setTimeout(() => setHint(null), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const clearSecret = async () => {
    if (!window.confirm('Limpar a secret access key gravada?')) return;
    try {
      const s = await api.updateObjectStorageSettings({ secretKey: '' });
      setSettings(s);
      setHint('secret limpa');
      setTimeout(() => setHint(null), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const runTest = async () => {
    setTesting(true);
    setError(null);
    setTestResult(null);
    try {
      const ovEndpoint = endpoint.trim();
      const ovRegion = region.trim() || 'auto';
      const ovAccess = accessKey.trim();
      if (!ovEndpoint || !ovAccess) {
        setError('preencha endpoint e access key pra testar');
        setTesting(false);
        return;
      }
      const r = await api.testObjectStorage({
        override: {
          endpoint: ovEndpoint,
          region: ovRegion,
          accessKey: ovAccess,
          // Secret: usa a do form se preenchida; senão mescla com a gravada
          // no backend (passando null força o merge).
          secretKey: secretKey || null,
          pathStyle,
        },
      });
      setTestResult(r);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">carregando…</div>;
  }

  return (
    <div className="p-5 max-w-3xl mx-auto w-full space-y-4">
      <div>
        <h1 className="text-[22px] font-medium tracking-tight">Object Storage</h1>
        <p className="text-[13px] text-zinc-500 mt-0.5">
          Configuração S3-compatível pra hospedar storage de backups, assets e ofertas de espaço
          incluso pros usuários. Default{' '}
          <a
            href="https://www.magalu.cloud/produtos/object-storage"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[color:var(--accent)] hover:underline"
          >
            Magalu Cloud Object Storage
          </a>{' '}
          (funciona com qualquer provedor S3-compat).
        </p>
      </div>

      <Card className="p-5 space-y-4">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[11.5px] text-zinc-500 font-mono">presets:</span>
          <button
            type="button"
            onClick={presetMagaluNE}
            className="text-[11.5px] px-2 py-0.5 rounded border hairline hover:bg-white/[.05] text-zinc-200"
            title="Magalu Cloud — Nordeste (Recife/Fortaleza)"
          >
            Magalu br-ne1 (Nordeste)
          </button>
          <button
            type="button"
            onClick={presetMagaluSE}
            className="text-[11.5px] px-2 py-0.5 rounded border hairline hover:bg-white/[.05] text-zinc-200"
            title="Magalu Cloud — Sudeste (São Paulo)"
          >
            Magalu br-se1 (Sudeste)
          </button>
          <button
            type="button"
            onClick={presetAws}
            className="text-[11.5px] px-2 py-0.5 rounded border hairline hover:bg-white/[.05] text-zinc-200"
          >
            AWS S3 (us-east-1)
          </button>
          <button
            type="button"
            onClick={presetB2}
            className="text-[11.5px] px-2 py-0.5 rounded border hairline hover:bg-white/[.05] text-zinc-200"
          >
            Backblaze B2
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
              Provider tag
            </div>
            <input
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              placeholder="magalu-cloud"
              className="w-full rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
            <div className="text-[11px] text-zinc-500 mt-1">Etiqueta livre — não afeta routing.</div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">Region</div>
            <input
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              placeholder="br-ne1"
              className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
          </div>
        </div>

        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">Endpoint</div>
          <input
            value={endpoint}
            onChange={(e) => setEndpoint(e.target.value)}
            placeholder="https://br-ne1.magaluobjects.com"
            className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
              Access Key
            </div>
            <input
              value={accessKey}
              onChange={(e) => setAccessKey(e.target.value)}
              placeholder="AKIA…"
              className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1 flex items-center justify-between">
              <span>Secret Key</span>
              {settings?.hasSecret && (
                <span className="text-emerald-400 normal-case tracking-normal text-[11.5px]">
                  ✓ gravada
                </span>
              )}
            </div>
            <input
              type="password"
              value={secretKey}
              onChange={(e) => setSecretKey(e.target.value)}
              placeholder={settings?.hasSecret ? '••••••••  (digite pra trocar)' : 'secret'}
              autoComplete="new-password"
              className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
            {settings?.hasSecret && (
              <button
                type="button"
                onClick={() => void clearSecret()}
                className="text-[11px] text-rose-300 hover:text-rose-200 mt-1"
              >
                limpar secret
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
              Bucket default (opcional)
            </div>
            <input
              value={defaultBucket}
              onChange={(e) => setDefaultBucket(e.target.value)}
              placeholder="scenter-backups"
              className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
            <div className="text-[11px] text-zinc-500 mt-1">
              Usado nas ofertas de storage incluso.
            </div>
          </div>
          <div className="flex flex-col justify-end gap-2 pb-1">
            <label className="flex items-center gap-2 text-[12.5px] text-zinc-300">
              <input
                type="checkbox"
                checked={pathStyle}
                onChange={(e) => setPathStyle(e.target.checked)}
              />
              <span>Path-style URLs <span className="text-zinc-500">(Magalu = sim)</span></span>
            </label>
          </div>
        </div>

        {error && (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-2 text-[12px] text-rose-200">
            {error}
          </div>
        )}
        {hint && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-2 text-[12px] text-emerald-200">
            {hint}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t hairline">
          <Btn
            variant="outline"
            size="sm"
            disabled={testing || saving}
            onClick={() => void runTest()}
          >
            {testing ? 'Testando…' : 'Testar conexão'}
          </Btn>
          <Btn variant="primary" size="sm" disabled={saving} onClick={() => void save()}>
            {saving ? 'Salvando…' : 'Salvar configuração'}
          </Btn>
        </div>
      </Card>

      {testResult && (
        <Card
          className={`p-4 border ${
            testResult.ok
              ? 'border-emerald-500/30 bg-emerald-500/5'
              : 'border-rose-500/30 bg-rose-500/5'
          }`}
        >
          <div className="text-[13px] font-medium mb-2 flex items-center gap-2">
            <span
              className={`inline-block w-2 h-2 rounded-full ${
                testResult.ok ? 'bg-emerald-400' : 'bg-rose-400'
              }`}
            />
            {testResult.ok ? 'Conexão OK' : 'Falhou'}
          </div>
          <dl className="grid grid-cols-[140px_1fr] gap-y-1 text-[12.5px] font-mono">
            <dt className="text-zinc-500">Latência</dt>
            <dd className="text-zinc-200">
              {testResult.latencyMs != null ? `${testResult.latencyMs} ms` : '—'}
            </dd>
            <dt className="text-zinc-500">Buckets</dt>
            <dd className="text-zinc-200">
              {testResult.buckets.length > 0 ? testResult.buckets.length : '—'}
            </dd>
            {testResult.error && (
              <>
                <dt className="text-zinc-500">Erro</dt>
                <dd className="text-rose-200 break-words">{testResult.error}</dd>
              </>
            )}
          </dl>
          {testResult.buckets.length > 0 && (
            <div className="mt-3 pt-3 border-t hairline">
              <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1.5 font-mono">
                Buckets encontrados
              </div>
              <div className="flex flex-wrap gap-1">
                {testResult.buckets.slice(0, 30).map((b) => (
                  <span
                    key={b}
                    className="text-[11.5px] font-mono px-1.5 py-0.5 rounded bg-white/[.04] text-zinc-300 ring-1 ring-white/[.06]"
                  >
                    {b}
                  </span>
                ))}
                {testResult.buckets.length > 30 && (
                  <span className="text-[11px] text-zinc-500 italic">
                    + {testResult.buckets.length - 30}
                  </span>
                )}
              </div>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

function AISettingsScreen() {
  const [settings, setSettings] = useState<AISettingsDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [provider, setProvider] = useState<AIProvider>('ollama');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<AITestResult | null>(null);
  const [savedHint, setSavedHint] = useState(false);
  // Models list — populated by clicking "Carregar modelos". When the list
  // exists, the `model` field renders as a <select>; until then, it's a
  // free-form text input.
  const [modelsResult, setModelsResult] = useState<AIListModelsResult | null>(null);
  const [loadingModels, setLoadingModels] = useState(false);

  const providerDef = AI_PROVIDERS.find((p) => p.id === provider) ?? AI_PROVIDERS[0]!;

  // Initial fetch — hydrate form from server.
  useEffect(() => {
    void (async () => {
      try {
        const s = await api.getAISettings();
        setSettings(s);
        setProvider(s.provider);
        setBaseUrl(s.baseUrl ?? '');
        setModel(s.model ?? '');
        setActive(s.active);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const handleProviderChange = (id: AIProvider) => {
    setProvider(id);
    const def = AI_PROVIDERS.find((p) => p.id === id)!;
    if (!baseUrl) setBaseUrl(def.defaultBase);
    if (!model) setModel(def.defaultModel);
    setTestResult(null);
    setModelsResult(null);
  };

  const loadModels = async () => {
    setError(null);
    setLoadingModels(true);
    try {
      const r = await api.listAIModels({
        provider,
        apiKey: apiKey.length > 0 ? apiKey : undefined,
        baseUrl: baseUrl.trim() || null,
      });
      setModelsResult(r);
      // If the persisted model isn't in the list, leave selection blank so
      // the user picks something valid.
      if (r.ok && model && !r.models.includes(model)) {
        // keep the value as-is — user can still type it if they want
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingModels(false);
    }
  };

  const save = async () => {
    setError(null);
    setSavedHint(false);
    setSaving(true);
    try {
      // apiKey is sent only when the user typed something. Empty string + a
      // previously-saved key means "clear", so we only forward apiKey when
      // user explicitly typed.
      const patch: AISettingsUpdateInput = {
        provider,
        baseUrl: baseUrl.trim() || null,
        model: model.trim() || null,
        active,
      };
      if (apiKey.length > 0) patch.apiKey = apiKey;
      const s = await api.updateAISettings(patch);
      setSettings(s);
      setApiKey('');
      setSavedHint(true);
      setTimeout(() => setSavedHint(false), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setError(null);
    setTestResult(null);
    setTesting(true);
    try {
      const r = await api.testAI({
        provider,
        apiKey: apiKey.length > 0 ? apiKey : undefined,
        baseUrl: baseUrl.trim() || null,
        model: model.trim() || null,
      });
      setTestResult(r);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  const clearKey = async () => {
    if (!confirm('Remover a API key salva?')) return;
    setSaving(true);
    try {
      const s = await api.updateAISettings({ apiKey: '' });
      setSettings(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">carregando…</div>;
  }

  return (
    <div className="p-5 max-w-3xl mx-auto w-full space-y-4">
      <div>
        <h1 className="text-[22px] font-medium tracking-tight">Inteligência Artificial</h1>
        <p className="text-[13px] text-zinc-500 mt-0.5">
          conecta um provider pra IA assistente — usada em scans, sugestões e remediação.
        </p>
      </div>

      <Card className="p-5 space-y-5">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-2">Provider</div>
          <div className="grid sm:grid-cols-3 gap-2">
            {AI_PROVIDERS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handleProviderChange(p.id)}
                className={`text-left rounded-md border p-3 transition-colors ${
                  provider === p.id
                    ? 'border-[color:var(--accent)]/50 bg-[color:var(--accent-soft)]'
                    : 'hairline hover:bg-white/[.025]'
                }`}
              >
                <div className="text-[13px] font-medium text-zinc-100">{p.name}</div>
                <div className="text-[11px] text-zinc-500 font-mono mt-1">
                  {p.needsKey ? 'API key obrigatória' : 'sem key · servidor local'}
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="base URL" v={baseUrl} onChange={setBaseUrl} mono />
          <div>
            <div className="flex items-baseline justify-between mb-1">
              <span className="text-[11px] uppercase tracking-wider text-zinc-500">model</span>
              <button
                type="button"
                onClick={() => void loadModels()}
                disabled={loadingModels}
                className="text-[11px] text-zinc-400 hover:text-[color:var(--accent)] inline-flex items-center gap-1 disabled:opacity-50"
              >
                <I.Refresh size={11} />{' '}
                {loadingModels ? 'carregando…' : modelsResult ? 'recarregar' : 'carregar modelos'}
              </button>
            </div>
            {modelsResult && modelsResult.ok && modelsResult.models.length > 0 ? (
              <select
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent"
              >
                <option value="">— selecione —</option>
                {modelsResult.models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
                {model && !modelsResult.models.includes(model) && (
                  <option value={model}>{model} (atual · fora da lista)</option>
                )}
              </select>
            ) : (
              <input
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent"
              />
            )}
          </div>
        </div>
        <div className="-mt-2 text-[11px] text-zinc-500 font-mono">{providerDef.modelHint}</div>

        {modelsResult && (
          <div
            className={`rounded-md border px-3 py-2 text-[12px] font-mono ${
              modelsResult.ok
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
            }`}
          >
            {modelsResult.ok ? (
              <>
                ✓ <strong>{modelsResult.count}</strong> modelo{modelsResult.count === 1 ? '' : 's'} disponível
                {modelsResult.count === 1 ? '' : 's'} · {modelsResult.latencyMs}ms · {modelsResult.provider}
                {provider === 'ollama' && modelsResult.count === 0 && (
                  <div className="mt-1 text-zinc-400 text-[11.5px]">
                    Nenhum modelo baixado. No servidor Ollama:{' '}
                    <span className="text-zinc-300">ollama pull llama3.1</span>
                  </div>
                )}
              </>
            ) : (
              <>
                ✗ não foi possível listar modelos · {modelsResult.latencyMs}ms
                {modelsResult.error && <div className="mt-1 break-all">{modelsResult.error}</div>}
              </>
            )}
          </div>
        )}

        {providerDef.needsKey && (
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">api key</div>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={settings?.hasApiKey ? '••••••••• (key salva — digite pra trocar)' : 'cole sua API key'}
              className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] text-zinc-100 ring-accent font-mono"
            />
            <div className="mt-1 text-[11px] text-zinc-500 font-mono flex justify-between">
              <span>
                {settings?.hasApiKey
                  ? 'key salva no servidor · não retornada por API'
                  : 'sem key salva'}
              </span>
              {settings?.hasApiKey && (
                <button
                  type="button"
                  onClick={() => void clearKey()}
                  className="text-rose-400 hover:text-rose-300"
                >
                  remover key salva
                </button>
              )}
            </div>
          </div>
        )}

        <label className="flex items-start gap-3 p-3 rounded-md border hairline cursor-pointer">
          <input
            type="checkbox"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
            className="mt-0.5 accent-[color:var(--accent)]"
          />
          <div className="flex-1">
            <div className="text-[13px] text-zinc-100">ativar IA</div>
            <div className="text-[11.5px] text-zinc-500">
              quando desligado, features que dependem de IA ficam indisponíveis no app.
            </div>
          </div>
        </label>

        {testResult && (
          <div
            className={`rounded-md border px-3 py-2.5 text-[12.5px] font-mono ${
              testResult.ok
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
            }`}
          >
            {testResult.ok ? (
              <>
                ✓ <strong>conectado</strong> · {testResult.provider} · model{' '}
                <span className="text-zinc-300">{testResult.model}</span> · {testResult.latencyMs}ms
                {testResult.reply && (
                  <div className="mt-1 text-zinc-300 text-[12px] non-font-mono italic">
                    "{testResult.reply}"
                  </div>
                )}
              </>
            ) : (
              <>
                ✗ <strong>falhou</strong> · {testResult.provider} · {testResult.latencyMs}ms
                {testResult.error && <div className="mt-1 break-all">{testResult.error}</div>}
              </>
            )}
          </div>
        )}

        {error && (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
            {error}
          </div>
        )}

        <div className="flex justify-between items-center pt-3 border-t hairline">
          <Btn variant="outline" size="md" onClick={() => void test()} disabled={testing || saving}>
            <I.Zap size={12} /> {testing ? 'Testando…' : 'Testar conexão'}
          </Btn>
          <div className="flex items-center gap-3">
            {savedHint && (
              <span className="text-[12px] text-emerald-300 font-mono">✓ salvo</span>
            )}
            <Btn variant="primary" size="md" onClick={() => void save()} disabled={saving || testing}>
              {saving ? 'Salvando…' : 'Salvar'}
            </Btn>
          </div>
        </div>

        {settings?.updatedAt && (
          <div className="text-[11px] text-zinc-500 font-mono pt-2 border-t hairline">
            última alteração{' '}
            {new Date(settings.updatedAt).toLocaleString('pt-BR')}{' '}
            {settings.updatedBy && <>por <span className="text-zinc-300">{settings.updatedBy}</span></>}
          </div>
        )}
      </Card>

      {/* Chat de teste escondido no MVP — ferramenta de debug útil mas não
          é a feature pela qual cliente paga. Reativar trocando false → true
          quando IA virar feature visível (ex.: "Explicar este alerta"). */}
      {false && <AIChatPanel settings={settings} />}
    </div>
  );
}

/**
 * Chatbot pra testar o provider configurado em conversa multi-turno.
 * Mensagens só vivem em memória — recarregar a página perde tudo.
 * Usa SEMPRE a config salva (não os campos não-salvos do form acima).
 */
function AIChatPanel({ settings }: { settings: AISettingsDTO | null }) {
  const [messages, setMessages] = useState<AIChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastMeta, setLastMeta] = useState<{ model: string | null; latencyMs: number } | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // Auto-scroll pro fim quando chega mensagem nova
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, sending]);

  const send = async () => {
    const text = input.trim();
    if (!text || sending) return;
    const next: AIChatMessage[] = [...messages, { role: 'user', content: text }];
    // Já anexamos uma bolha de assistant vazia que será preenchida em tempo
    // real conforme os chunks chegam.
    setMessages([...next, { role: 'assistant', content: '' }]);
    setInput('');
    setError(null);
    setSending(true);
    let acc = '';
    try {
      await api.chatAIStream({ messages: next }, (e) => {
        if (e.type === 'chunk') {
          acc += e.text;
          setMessages((curr) => {
            // substitui sempre o último item (assistant em construção)
            const copy = curr.slice(0, -1);
            copy.push({ role: 'assistant', content: acc });
            return copy;
          });
        } else if (e.type === 'done') {
          setLastMeta({ model: e.model, latencyMs: e.latencyMs });
        } else if (e.type === 'error') {
          setError(e.error);
        }
      });
      // Se a resposta saiu vazia (erro silencioso do provider), remove a bolha
      if (!acc) {
        setMessages((curr) => curr.slice(0, -1));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      // remove bolha vazia se nada chegou
      if (!acc) {
        setMessages((curr) => curr.slice(0, -1));
      }
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  };

  const clear = () => {
    if (messages.length === 0) return;
    setMessages([]);
    setError(null);
    setLastMeta(null);
  };

  const disabled = !settings?.active;

  return (
    <Card className="p-5 space-y-3">
      <div className="flex items-baseline justify-between">
        <div>
          <h2 className="text-[15px] font-medium tracking-tight">Chat de teste</h2>
          <p className="text-[12px] text-zinc-500 mt-0.5">
            converse com o provider salvo · só em memória · recarregar a página apaga tudo
          </p>
        </div>
        <button
          type="button"
          onClick={clear}
          disabled={messages.length === 0 || sending}
          className="text-[11px] text-zinc-400 hover:text-rose-300 disabled:opacity-40"
        >
          limpar conversa
        </button>
      </div>

      {disabled && (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-200 font-mono">
          IA está desativada — ative no card acima pra usar o chat.
        </div>
      )}

      <div
        ref={scrollRef}
        className="rounded-md border hairline bg-black/20 p-3 h-[360px] overflow-y-auto space-y-3"
      >
        {messages.length === 0 && !sending && (
          <div className="text-[12px] text-zinc-500 font-mono italic text-center pt-24">
            digite uma mensagem abaixo pra começar
          </div>
        )}
        {messages.map((m, i) => {
          const isLast = i === messages.length - 1;
          const isStreaming = isLast && sending && m.role === 'assistant';
          const isEmptyStreaming = isStreaming && m.content === '';
          return (
            <div
              key={i}
              className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[85%] rounded-md px-3 py-2 text-[13px] whitespace-pre-wrap break-words ${
                  m.role === 'user'
                    ? 'bg-[color:var(--accent-soft)] border border-[color:var(--accent)]/30 text-zinc-100'
                    : 'bg-white/[.04] border hairline text-zinc-200'
                }`}
              >
                {isEmptyStreaming ? (
                  <span className="text-zinc-500 font-mono italic">pensando…</span>
                ) : (
                  <>
                    {m.content}
                    {isStreaming && (
                      <span className="inline-block w-1.5 h-3.5 ml-0.5 bg-zinc-400 animate-pulse align-text-bottom" />
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {error && (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono break-all">
          {error}
        </div>
      )}

      <div className="flex gap-2 items-end">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
          rows={2}
          placeholder={disabled ? 'IA desativada' : 'mensagem… (Enter envia · Shift+Enter quebra linha)'}
          disabled={disabled || sending}
          className="flex-1 rounded-md border hairline bg-black/20 px-2.5 py-2 text-[13px] text-zinc-100 ring-accent resize-none disabled:opacity-50"
        />
        <Btn
          variant="primary"
          size="md"
          onClick={() => void send()}
          disabled={disabled || sending || !input.trim()}
        >
          {sending ? '…' : 'Enviar'}
        </Btn>
      </div>

      {lastMeta && (
        <div className="text-[11px] text-zinc-500 font-mono">
          última resposta · model{' '}
          <span className="text-zinc-300">{lastMeta.model ?? '—'}</span> · {lastMeta.latencyMs}ms
        </div>
      )}
    </Card>
  );
}






/**
 * Override por-usuário do feed "Atividade recente". Os valores aqui são
 * só pra visualização — não afetam o que está no banco. São clampados
 * pelo teto que o admin definiu em "Sistema".
 */




export function Dashboard({
  theme,
  setTheme,
  onLanding,
  prefs,
  setPref,
  resetPrefs,
}: {
  theme: Theme;
  setTheme: (t: Theme) => void;
  onLanding: () => void;
  prefs: UserPreferences;
  setPref: <K extends keyof UserPreferences>(k: K, v: UserPreferences[K]) => void;
  resetPrefs: () => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  // Drawer da sidebar no mobile (< md). Default fechado; abre via hamburger
  // do TopBar e fecha automaticamente ao navegar pra nova seção.
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  // Browser notifications pra alertas — mounted no top-level pra ser
  // sempre ativo enquanto o user tá logado, independente da rota.
  // O hook NÃO dispara nada se a permission não estiver granted ou se
  // o user tiver desligado na preferência.
  useBrowserAlertNotifications(prefs.notificationsBrowserEnabled === true);

  // Digest diário — re-notifica 1×/dia sobre alertas críticos abertos
  // há mais de 24h. Rate-limit via `notificationsLastDigestAt`:
  // mesmo que o user abra o sCenter 10× no mesmo dia, só dispara uma
  // notificação. Garantia importante pra evitar fadiga de alerta.
  const { t: tDashboard } = useTranslation('dashboard');

  // Auto-logout por inatividade — sCenter é produto de segurança, tela
  // aberta esquecida = acesso total à frota. 15min de inatividade →
  // logout + toast explicando o motivo. Segunda camada do TTL do JWT.
  const { logout: doLogout, user: authUser } = useAuth();
  const inactivityToast = useToast();
  useInactivityLogout({
    timeoutMinutes: 15,
    enabled: !!authUser,
    onTimeout: () => {
      inactivityToast.info(tDashboard('auth.inactivity_logout'));
      void doLogout();
    },
  });
  useEffect(() => {
    if (prefs.notificationsBrowserEnabled !== true) return;
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;
    const lastDigest = prefs.notificationsLastDigestAt
      ? new Date(prefs.notificationsLastDigestAt).getTime()
      : 0;
    const ONE_DAY_MS = 24 * 60 * 60_000;
    if (Date.now() - lastDigest < ONE_DAY_MS) return;
    // Pequeno delay pra não competir com outras chamadas no mount.
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const alerts = await api.listAlerts(false);
          const cutoff = Date.now() - ONE_DAY_MS;
          const staleCrit = alerts.filter(
            (a) =>
              a.severity === 'critical' &&
              !a.resolvedAt &&
              new Date(a.triggeredAt).getTime() <= cutoff,
          );
          if (staleCrit.length === 0) {
            // Nada antigo pra lembrar; ainda assim atualizamos lastDigestAt
            // pra não re-checar a cada page load.
            setPref('notificationsLastDigestAt', new Date().toISOString());
            return;
          }
          const oldestMs = staleCrit.reduce(
            (min, a) => Math.min(min, new Date(a.triggeredAt).getTime()),
            Date.now(),
          );
          const oldestDays = Math.max(1, Math.floor((Date.now() - oldestMs) / ONE_DAY_MS));
          const n = new Notification(tDashboard('digest_notif.title'), {
            body: tDashboard('digest_notif.body', { count: staleCrit.length, days: oldestDays }),
            icon: '/favicon.svg',
            tag: 'scenter:digest',
            requireInteraction: true,
          });
          n.onclick = () => {
            window.focus();
            window.history.pushState({}, '', '/');
            window.dispatchEvent(new PopStateEvent('popstate'));
            n.close();
          };
          setPref('notificationsLastDigestAt', new Date().toISOString());
        } catch {
          // listAlerts não-essencial; falha silenciosa
        }
      })();
    }, 3000);
    return () => clearTimeout(timer);
    // Só roda no mount + quando o toggle muda — não re-roda em mudanças
    // do timestamp (evita loop).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.notificationsBrowserEnabled]);
  const { route, navigate } = useRouter();
  const { servers, error: serversError, reload, liveConnected } = useServers();
  // Contagem live pra badges do sidebar:
  //   findings   — CVEs classificadas (sem unknown) pendentes
  //   hardening  — soma fail+warn dos audits em todos os servers
  const { summary: findings } = useFindingsSummary();
  // Respeita a preferência do usuário (Configurações → Notificações de
  // vulnerabilidade). Default = só `critical`. Se ele marcar Altas também,
  // a sidebar soma critical+high — coerente com o card da home.
  const vulnsCount = useMemo(() => {
    if (!findings) return 0;
    const sel = new Set(prefs.vulnNotifySeverities ?? ['critical']);
    return (['critical', 'high', 'medium', 'low'] as const)
      .filter((s) => sel.has(s))
      .reduce((n, s) => n + findings.bySeverity[s], 0);
  }, [findings, prefs.vulnNotifySeverities]);
  const hardeningCount = useMemo(() => {
    let total = 0;
    for (const s of servers) {
      const sc = s.latestSnapshot?.securityCounts;
      if (!sc) continue;
      total += sc.fail + sc.warn;
    }
    return total;
  }, [servers]);
  // Contagem de alertas de MONITORAMENTO (recursos + disponibilidade) —
  // hardening / updates / cpanel não entram (cada um tem sua própria
  // página). Usado pra badge no sub-item "Alertas" abaixo de Monitoramento.
  const { alerts: allAlertsForBadge } = useAlerts();
  const monitoringAlertsCount = useMemo(() => {
    const set = new Set<string>(MONITORING_RULE_IDS);
    return allAlertsForBadge.filter((a) => !a.resolvedAt && set.has(a.ruleId)).length;
  }, [allAlertsForBadge]);

  const handleOpenServer = (dto: ServerDTO) => {
    navigate({ section: 'detail', serverId: dto.id });
  };
  const handleBackServers = () => {
    navigate({ section: 'servers' });
  };
  const handleAddDone = async () => {
    await reload();
    navigate({ section: 'home' });
  };
  // Helper que mapeia setSection-legado pra navigate. Mantém a API
  // dos sub-componentes (HomeScreen, ServersScreen) inalterada.
  const setSection = (s: DashboardSection) => {
    if (s === 'detail') return; // detail exige serverId; nunca vem de menu
    navigate({ section: s } as Route);
  };

  const openServerId = route.section === 'detail' ? route.serverId : null;
  const openTab = route.section === 'detail' ? route.tab : undefined;
  const openDto = openServerId != null ? servers.find((s) => s.id === openServerId) ?? null : null;
  const section: DashboardSection = route.section as DashboardSection;
  const sidebarSection: DashboardSection =
    section === 'detail' ? 'servers' : section === 'add' ? 'servers' : section;

  return (
    <div className="h-screen flex surface-2">
      <Sidebar
        section={sidebarSection}
        setSection={(s) => {
          // Fecha o drawer mobile assim que escolhe uma seção — UX padrão.
          setMobileNavOpen(false);
          navigate({ section: s } as Route);
        }}
        collapsed={collapsed}
        setCollapsed={setCollapsed}
        onLanding={onLanding}
        serversCount={servers.length}
        vulnsCount={vulnsCount}
        hardeningCount={hardeningCount}
        monitoringAlertsCount={monitoringAlertsCount}
        mobileOpen={mobileNavOpen}
        onMobileClose={() => setMobileNavOpen(false)}
      />
      <div className="flex-1 flex flex-col min-w-0">
        <TopBar
          theme={theme}
          setTheme={setTheme}
          onLanding={onLanding}
          liveConnected={liveConnected}
          onMobileMenuOpen={() => setMobileNavOpen(true)}
        />
        <PlanRibbon />
        <main className="flex-1 overflow-auto nice-scroll">
          {serversError && (
            <div className="m-5 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
              backend offline: {serversError}
            </div>
          )}
          {section === 'home' && (
            <HomeScreen
              servers={servers}
              onOpenServer={handleOpenServer}
              onSection={setSection}
              reload={reload}
              vulnSeverities={prefs.vulnNotifySeverities ?? ['critical']}
            />
          )}
          {section === 'servers' && (
            <ServersListScreen
              servers={servers}
              onOpenServer={handleOpenServer}
              onSection={setSection}
              reload={reload}
            />
          )}
          {section === 'detail' && (
            <ServerDetail
              dto={openDto}
              initialTab={openTab}
              onBack={handleBackServers}
              onTabChange={(tab) =>
                navigate(
                  { section: 'detail', serverId: openServerId!, tab },
                  { replace: true },
                )
              }
              reload={reload}
            />
          )}
          {section === 'backups' && <BackupsScreen />}
          {section === 'add' && <AddServerScreen onDone={() => void handleAddDone()} />}
          {section === 'security' && (
            <SecurityScreen servers={servers} onOpenServer={handleOpenServer} />
          )}
          {section === 'monitoring' && <MonitoringScreen />}
          {section === 'alerts' && <AlertsScreen servers={servers} />}
          {section === 'help' && (
            <HelpScreen
              category={route.section === 'help' ? route.category ?? null : null}
              topic={route.section === 'help' ? route.topic ?? null : null}
            />
          )}
          {section === 'settings' && (
            <SettingsScreen prefs={prefs} setPref={setPref} resetPrefs={resetPrefs} />
          )}
          {section === 'billing' && <BillingScreen />}
          {section === 'admin-ai' && <AISettingsScreen />}
          {section === 'admin-system' && <SystemSettingsScreen />}
          {section === 'admin-brand' && <BrandSettingsScreen />}
          {section === 'admin-smtp' && <SmtpSettingsScreen />}
          {section === 'admin-google-oauth' && <GoogleOAuthSettingsScreen />}
          {section === 'admin-proxy' && <ProxySettingsScreen />}
          {section === 'admin-object-storage' && <ObjectStorageSettingsScreen />}
          {section === 'admin-email-logs' && <EmailLogsScreen />}
          {section === 'admin-cve' && <CveSettingsScreen />}
          {section === 'admin-users' && <AdminUsersScreen />}
          {section === 'admin-plans' && <AdminPlansScreen />}
          {section === 'admin-billing' && <AdminBillingSettingsScreen />}
          {section === 'vulnerabilities' && (
            <VulnerabilitiesScreen
              onOpenServer={(publicId) =>
                navigate({ section: 'detail', serverId: publicId, tab: 'updates' })
              }
            />
          )}
          {route.section === 'activity' && (
            <ActivityDetailScreen
              activityId={route.activityId}
              servers={servers}
              onOpenServer={handleOpenServer}
              onBack={() => navigate({ section: 'home' })}
            />
          )}
        </main>
        <AppFooter />
      </div>
    </div>
  );
}

/**
 * Footer fixo no fim do layout — exibe a versão da aplicação (injetada
 * em build via `define` no vite.config.ts). Pequeno e discreto, fica
 * visível em todas as páginas do app. Mobile: padding reduzido pra
 * não competir com o conteúdo.
 */
function AppFooter() {
  const { t } = useTranslation('dashboard');
  return (
    <footer className="shrink-0 border-t hairline px-3 sm:px-5 py-2 flex items-center justify-between gap-3 text-[10.5px] font-mono text-zinc-500">
      <span className="truncate">sCenter</span>
      <span className="tabnum">{t('footer.version', { version: __APP_VERSION__ })}</span>
    </footer>
  );
}
