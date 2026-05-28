import { Fragment, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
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
  StatusDot,
  Tabs,
  ThemeToggle,
  Wordmark,
  type Theme,
} from '@/components/ui';
import { formatAge, useAlerts, useFindingsSummary, useNowTick, useServers } from '@/hooks/useServers';
import { MONITORING_RULE_IDS } from '@repo/types';
import { api, type ApiKeyDTO } from '@/lib/api';
import type {
  AIChatMessage,
  ActivityDTO,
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
  SecurityAuditReport,
  SecurityCheckStatus,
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
import { AlertRulesScreen } from '@/features/settings/AlertRulesScreen';
import { useBrowserAlertNotifications } from '@/hooks/useBrowserAlertNotifications';
import { useInactivityLogout } from '@/hooks/useInactivityLogout';
import { useToast } from '@/components/Toast';
import { UtilBar } from '@/features/home/UtilBar';
import { Field } from '@/components/Field';
// SecurityCountCard ainda é usado pela página SecurityScreen (global).
// ServerSecurityTab idem (SecurityScreen renderiza ela inline).
import { ServerSecurityTab, SecurityCountCard } from '@/features/server-detail/tabs/ServerSecurityTab';
// Usados por ServersScreen (delete em massa) e CpanelUpdateActivityCard.
import { SecurityFixTerminalModal } from '@/features/server-detail/SecurityFixTerminalModal';
import { fmtUptime } from '@/lib/format';
import { HelpLink } from '@/components/HelpLink';
import { Modal } from '@/components/Modal';
// TerminalModal, SECURITY_STATUS_STYLES, securityFixes helpers viraram dep
// das tabs extraídas (Security/Updates) — removidos do scope do Dashboard.
import { HELP_CATEGORIES, categoryOfSection, type HelpCategory } from '@/lib/helpRoutes';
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



/**
 * Card de contexto pra atividade `cpanel_update_available`. Mostra
 * current → latest e oferece botão "Aplicar upgrade pelo sCenter" que
 * enfileira a tool `cpanel_upgrade` no agent e abre o terminal modal.
 *
 * O upcp é tocado com `--force` (mesmo flag que sysadmin usa quando roda
 * manual em janela de manutenção atrasada). 15-60 min típico; timeout
 * duro de 2h no agent.
 */
function CpanelUpdateActivityCard({
  activity,
  server,
}: {
  activity: ActivityDTO;
  server: ServerDTO;
}) {
  const snap = server.latestSnapshot;
  const current =
    typeof activity.data?.currentVersion === 'string'
      ? (activity.data.currentVersion as string)
      : snap?.cpanelVersion ?? null;
  const latest =
    typeof activity.data?.latestVersion === 'string'
      ? (activity.data.latestVersion as string)
      : snap?.latestCpanelVersion ?? null;

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [taskId, setTaskId] = useState<number | null>(null);
  const agentOnline = server.agent.online;
  // Só faz sentido oferecer o botão se o servidor ainda tem patch nova
  // pendente. Quando o user atualiza, o snapshot zera `latestCpanelVersion`
  // mas a atividade histórica ainda mostra o card (sem botão).
  const stillOutdated = !!snap?.latestCpanelVersion;

  async function enqueue() {
    setError(null);
    setBusy(true);
    try {
      const t = await api.enqueueTask(server.id, { tool: 'cpanel_upgrade' });
      setTaskId(t.id);
      setConfirmOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Card className="overflow-hidden">
        <div className="px-4 h-11 border-b hairline flex items-center justify-between">
          <h2 className="text-[14px] font-medium">Nova versão do cPanel</h2>
          {latest && current && (
            <span className="text-[11.5px] font-mono text-zinc-400">
              <span className="text-zinc-300">{current}</span>
              <span className="text-zinc-500 mx-1.5">→</span>
              <span className="text-amber-300">{latest}</span>
            </span>
          )}
        </div>
        <div className="p-5 space-y-4 text-[13px] text-zinc-300">
          <p>
            Uma nova versão patch foi publicada pelo cPanel dentro do mesmo major do que está
            instalado. Esse tipo de upgrade é seguro (fixes/seg) — diferente de mudar de major,
            que envolve troca de tier (LTS/CURRENT/STABLE).
          </p>

          {stillOutdated && (
            <div className="rounded-md border hairline bg-white/[.02] p-3">
              <div className="text-[12.5px] text-zinc-200 font-medium mb-1.5">
                Aplicar pelo sCenter
              </div>
              <p className="text-[12px] text-zinc-400 mb-2.5">
                O agent vai rodar <span className="font-mono">/scripts/upcp --force</span>{' '}
                diretamente no servidor. Você acompanha a saída ao vivo no terminal.
                Processo leva tipicamente 15–60 min — pode fechar a janela depois de iniciar.
              </p>
              <div className="flex items-center gap-2 flex-wrap">
                <Btn
                  size="sm"
                  variant="primary"
                  disabled={!agentOnline || busy}
                  onClick={() => setConfirmOpen(true)}
                >
                  <I.Refresh size={12} /> Aplicar upgrade pelo sCenter
                </Btn>
                {!agentOnline && (
                  <span className="text-[11.5px] text-amber-300">
                    agent offline — não dá pra disparar agora
                  </span>
                )}
              </div>
            </div>
          )}

          <div>
            <div className="text-[12px] text-zinc-500 mb-1.5">ou aplicar manualmente via shell</div>
            <pre className="rounded-md border hairline bg-[#070709] p-3 text-[12px] font-mono text-zinc-200 overflow-x-auto">
{`sudo /scripts/upcp --force`}
            </pre>
            <div className="text-[12px] text-zinc-500 mt-2 mb-1.5">ou pelo WHM</div>
            <pre className="rounded-md border hairline bg-[#070709] p-3 text-[12px] font-mono text-zinc-200 overflow-x-auto">
{`WHM > Home > cPanel > Upgrade to Latest Version`}
            </pre>
          </div>

          <p className="text-[12px] text-zinc-500 pt-2 border-t hairline">
            O alerta fecha sozinho assim que o agent reportar a nova versão.
          </p>
        </div>
      </Card>

      {confirmOpen && (
        <Modal onClose={() => !busy && setConfirmOpen(false)} title="Confirmar upgrade do cPanel">
          <div className="space-y-3 text-[13px] text-zinc-300">
            <p>
              O agent vai executar <span className="font-mono">/scripts/upcp --force</span> em{' '}
              <span className="font-mono text-zinc-200">{server.label}</span>.
            </p>
            <ul className="list-disc list-inside text-[12.5px] text-zinc-400 space-y-1">
              <li>Processo leva 15–60 min e reinicia serviços do cPanel durante o upgrade.</li>
              <li>Webmail, WHM e Email podem ficar indisponíveis por alguns segundos a minutos.</li>
              <li>É recomendado rodar em janela de manutenção.</li>
            </ul>
            {error && (
              <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-2 text-[12px] text-rose-200">
                {error}
              </div>
            )}
            <div className="flex items-center justify-end gap-2 pt-2">
              <Btn variant="ghost" size="sm" disabled={busy} onClick={() => setConfirmOpen(false)}>
                Cancelar
              </Btn>
              <Btn variant="primary" size="sm" disabled={busy} onClick={enqueue}>
                {busy ? 'Enfileirando…' : 'Sim, aplicar agora'}
              </Btn>
            </div>
          </div>
        </Modal>
      )}

      {taskId != null && (
        <SecurityFixTerminalModal
          serverId={server.id}
          taskId={taskId}
          title={`Upgrade do cPanel: ${current ?? '?'} → ${latest ?? '?'}`}
          onClose={() => setTaskId(null)}
        />
      )}
    </>
  );
}


// Presets de cron movidos pra dentro de cada Form (ProxyProbeForm, ScheduledShellForm)
// e traduzidos via i18n. Mantemos a constante removida pra evitar drift.


/**
 * Página "Segurança" — visão consolidada cruzando o último audit de cada
 * servidor. Faz N fetches paralelos a /api/servers/:id/security e agrega:
 *   • contagem total de fail/warn/unknown/pass
 *   • ranking de checks mais recorrentes (mesmo problema em vários hosts)
 *   • tabela por servidor com score, idade do audit e click pra detalhar
 *
 * Recarrega quando o usuário pede (botão) ou quando a lista de servidores
 * muda. Não escuta SSE direto — auditoria roda a cada ~10min no agent;
 * abrir a página e clicar "recarregar" é suficiente.
 */
type ServerSecurityState = {
  loading: boolean;
  report: SecurityAuditReport | null;
  error: string | null;
};

function SecurityScreen({
  servers,
  onOpenServer,
}: {
  servers: ServerDTO[];
  onOpenServer: (dto: ServerDTO) => void;
}) {
  const { t } = useTranslation('hubs', { keyPrefix: 'hardening' });
  const now = useNowTick();
  const [byServer, setByServer] = useState<Record<string, ServerSecurityState>>({});
  const [loadingAll, setLoadingAll] = useState(false);

  // Chave estável: só os IDs ordenados. `servers` ganha nova referência a
  // cada `snapshot:created` (heartbeat de qualquer servidor) — se a gente
  // dependesse do array inteiro, a tela inteira piscava em loop. O audit
  // de segurança não muda com cpu/ram, só com nova lista de servidores ou
  // refresh manual.
  const serverIdsKey = useMemo(() => servers.map((s) => s.id).sort().join(','), [servers]);
  // Ref pra acessar a lista mais nova dentro do load sem invalidar a key.
  const serversRef = useRef(servers);
  useEffect(() => {
    serversRef.current = servers;
  }, [servers]);

  const load = useCallback(async () => {
    const list = serversRef.current;
    setLoadingAll(true);
    const init: Record<string, ServerSecurityState> = {};
    for (const s of list) {
      init[s.id] = { loading: true, report: null, error: null };
    }
    setByServer(init);
    await Promise.all(
      list.map(async (s) => {
        try {
          const r = await api.getSecurity(s.id);
          setByServer((prev) => ({
            ...prev,
            [s.id]: { loading: false, report: r.report, error: null },
          }));
        } catch (err) {
          setByServer((prev) => ({
            ...prev,
            [s.id]: {
              loading: false,
              report: null,
              error: err instanceof Error ? err.message : String(err),
            },
          }));
        }
      }),
    );
    setLoadingAll(false);
  }, []);

  useEffect(() => {
    if (!serverIdsKey) return;
    void load();
  }, [serverIdsKey, load]);

  // Agregações
  const aggregated = useMemo(() => {
    let fail = 0;
    let warn = 0;
    let unknown = 0;
    let pass = 0;
    let serversWithReport = 0;
    let serversWithFail = 0;
    let serversWithWarn = 0;
    // Recorrência: por check.id → quantos servidores falharam/avisaram
    const byCheck = new Map<
      string,
      { id: string; label: string; severity: string; fail: number; warn: number }
    >();
    for (const s of servers) {
      const st = byServer[s.id];
      if (!st?.report) continue;
      serversWithReport++;
      let hasFail = false;
      let hasWarn = false;
      for (const c of st.report.checks) {
        if (c.status === 'fail') fail++;
        else if (c.status === 'warn') warn++;
        else if (c.status === 'unknown') unknown++;
        else if (c.status === 'pass') pass++;
        if (c.status === 'fail' || c.status === 'warn') {
          if (c.status === 'fail') hasFail = true;
          else hasWarn = true;
          const prev = byCheck.get(c.id) ?? {
            id: c.id,
            label: c.label,
            severity: c.severity,
            fail: 0,
            warn: 0,
          };
          if (c.status === 'fail') prev.fail++;
          else prev.warn++;
          byCheck.set(c.id, prev);
        }
      }
      if (hasFail) serversWithFail++;
      else if (hasWarn) serversWithWarn++;
    }
    const topChecks = [...byCheck.values()].sort(
      (a, b) => b.fail * 10 + b.warn - (a.fail * 10 + a.warn),
    );
    return {
      fail,
      warn,
      unknown,
      pass,
      serversWithReport,
      serversWithFail,
      serversWithWarn,
      topChecks,
    };
  }, [servers, byServer]);

  // Linha por servidor — ordenada: fail > warn > sem audit > ok
  const rows = useMemo(() => {
    return [...servers]
      .map((s) => {
        const st = byServer[s.id] ?? { loading: true, report: null, error: null };
        const r = st.report;
        const counts = r
          ? r.checks.reduce<Record<SecurityCheckStatus, number>>(
              (acc, c) => {
                acc[c.status] = (acc[c.status] ?? 0) + 1;
                return acc;
              },
              { pass: 0, fail: 0, warn: 0, unknown: 0 },
            )
          : null;
        const total = r ? r.checks.length : 0;
        const score = r && total > 0 ? Math.round((counts!.pass / total) * 100) : null;
        const tier =
          counts == null
            ? 'na'
            : counts.fail > 0
              ? 'fail'
              : counts.warn > 0
                ? 'warn'
                : 'ok';
        return { server: s, state: st, counts, total, score, tier };
      })
      .sort((a, b) => {
        const rank = { fail: 0, warn: 1, na: 2, ok: 3 } as Record<string, number>;
        return rank[a.tier] - rank[b.tier];
      });
  }, [servers, byServer]);

  return (
    <div className="grid grid-cols-12 gap-4 p-5 nice-scroll">
      <div className="col-span-12 flex items-end justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-[22px] font-medium tracking-tight inline-flex items-center gap-2">
            {t('title')} <HelpLink anchor="hardening" />
          </h1>
          <p className="text-[13px] text-zinc-500 mt-0.5">{t('subtitle')}</p>
        </div>
        <div className="flex gap-2">
          <Btn variant="outline" size="md" onClick={() => void load()}>
            <I.Refresh size={13} /> {loadingAll ? t('reloading') : t('reload')}
          </Btn>
        </div>
      </div>

      {/* KPIs de severidade — usa o mesmo estilo da aba por servidor */}
      <div className="col-span-12 grid grid-cols-2 lg:grid-cols-4 gap-3">
        <SecurityCountCard status="fail" count={aggregated.fail} />
        <SecurityCountCard status="warn" count={aggregated.warn} />
        <SecurityCountCard status="unknown" count={aggregated.unknown} />
        <SecurityCountCard status="pass" count={aggregated.pass} />
      </div>

      {/* Servidores: críticos / avisos / ok */}
      <div className="col-span-12 grid grid-cols-3 gap-3">
        <Card className="p-3">
          <div className="text-[10.5px] uppercase tracking-wider text-zinc-500">
            {t('servers_failing')}
          </div>
          <div className="text-[22px] font-semibold tabnum mt-0.5 text-rose-300">
            {aggregated.serversWithFail}
            <span className="text-zinc-500 text-[14px] font-normal"> / {servers.length}</span>
          </div>
        </Card>
        <Card className="p-3">
          <div className="text-[10.5px] uppercase tracking-wider text-zinc-500">
            {t('servers_warning')}
          </div>
          <div className="text-[22px] font-semibold tabnum mt-0.5 text-amber-300">
            {aggregated.serversWithWarn}
            <span className="text-zinc-500 text-[14px] font-normal"> / {servers.length}</span>
          </div>
        </Card>
        <Card className="p-3">
          <div className="text-[10.5px] uppercase tracking-wider text-zinc-500">
            {t('servers_ok')}
          </div>
          <div className="text-[22px] font-semibold tabnum mt-0.5 text-emerald-300">
            {aggregated.serversWithReport - aggregated.serversWithFail - aggregated.serversWithWarn}
            <span className="text-zinc-500 text-[14px] font-normal"> / {servers.length}</span>
          </div>
        </Card>
      </div>

      {/* Recorrência: mesmo check falhando em vários servidores */}
      <div className="col-span-12 lg:col-span-7">
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between px-4 h-11 border-b hairline">
            <h2 className="text-[14px] font-medium">{t('servers_card_title')}</h2>
            <span className="text-[11.5px] font-mono text-zinc-500">
              {t('servers_card_meta', { count: aggregated.serversWithReport, total: servers.length })}
            </span>
          </div>
          {rows.length === 0 ? (
            <div className="px-4 py-8 text-center text-[12.5px] text-zinc-500">{t('empty_state')}</div>
          ) : (
            <div className="overflow-auto">
              <table className="w-full text-[12.5px]">
                <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
                  <tr>
                    {[
                      t('table.server'),
                      t('table.score'),
                      t('table.fails'),
                      t('table.warnings'),
                      t('table.unknown'),
                      t('table.audit'),
                      '',
                    ].map((h, idx) => (
                      <th
                        key={idx}
                        className="text-left font-medium px-3 py-2 border-b hairline"
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ server, state, counts, total, score, tier }) => {
                    const auditAt = state.report
                      ? new Date(state.report.collectedAt).getTime()
                      : null;
                    const tierBorder =
                      tier === 'fail'
                        ? 'border-l-2 border-l-rose-500/70'
                        : tier === 'warn'
                          ? 'border-l-2 border-l-amber-500/70'
                          : tier === 'na'
                            ? 'border-l-2 border-l-zinc-500/40'
                            : '';
                    const scoreColor =
                      score == null
                        ? 'text-zinc-500'
                        : score >= 90
                          ? 'text-emerald-300'
                          : score >= 70
                            ? 'text-amber-300'
                            : 'text-rose-300';
                    return (
                      <tr
                        key={server.id}
                        onClick={() => onOpenServer(server)}
                        className={`border-b hairline last:border-b-0 hover:bg-white/[.025] cursor-pointer ${tierBorder}`}
                      >
                        <td className="px-3 py-2 font-mono">
                          <div className="flex flex-col leading-tight">
                            <span className="truncate">{server.label}</span>
                            <span className="text-[11px] text-zinc-500 truncate">
                              {server.hostname}
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-2 font-mono tabnum">
                          {score == null ? (
                            <span className="text-zinc-500">—</span>
                          ) : (
                            <span className={scoreColor}>
                              {score}%
                              <span className="text-zinc-500 text-[11px]"> / {total}</span>
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono tabnum">
                          {counts ? (
                            counts.fail > 0 ? (
                              <span className="text-rose-300">{counts.fail}</span>
                            ) : (
                              <span className="text-zinc-500">0</span>
                            )
                          ) : (
                            <span className="text-zinc-600">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono tabnum">
                          {counts ? (
                            counts.warn > 0 ? (
                              <span className="text-amber-300">{counts.warn}</span>
                            ) : (
                              <span className="text-zinc-500">0</span>
                            )
                          ) : (
                            <span className="text-zinc-600">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono tabnum text-zinc-400">
                          {counts ? counts.unknown : <span className="text-zinc-600">—</span>}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-500 tabnum">
                          {state.loading
                            ? t('audit_loading')
                            : auditAt
                              ? t('audit_ago', { age: formatAge(auditAt, now) })
                              : state.error
                                ? <span className="text-rose-400">{t('audit_error')}</span>
                                : t('audit_none')}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <I.ArrowR size={11} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <div className="col-span-12 lg:col-span-5">
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between px-4 h-11 border-b hairline">
            <h2 className="text-[14px] font-medium">{t('recurring_title')}</h2>
            <span className="text-[11.5px] font-mono text-zinc-500">
              {t('recurring_count', { count: aggregated.topChecks.length })}
            </span>
          </div>
          {aggregated.topChecks.length === 0 ? (
            <div className="px-4 py-8 text-center text-[12.5px] text-zinc-500">
              {aggregated.serversWithReport === 0
                ? t('recurring_empty_waiting')
                : t('recurring_empty_ok')}
            </div>
          ) : (
            <div className="divide-y hairline">
              {aggregated.topChecks.slice(0, 12).map((c) => {
                const sevColor =
                  c.severity === 'high'
                    ? 'text-rose-300'
                    : c.severity === 'medium'
                      ? 'text-amber-300'
                      : 'text-zinc-300';
                return (
                  <div key={c.id} className="px-4 py-2.5 flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-[12.5px] truncate">{c.label}</div>
                      <div className="text-[10.5px] font-mono text-zinc-500 mt-0.5">
                        <span className={sevColor}>{c.severity}</span> · id:{c.id}
                      </div>
                    </div>
                    <div className="shrink-0 flex items-center gap-2 font-mono text-[11.5px] tabnum">
                      {c.fail > 0 && (
                        <span className="text-rose-300">
                          {t('recurring_fails', { count: c.fail })}
                        </span>
                      )}
                      {c.warn > 0 && (
                        <span className="text-amber-300">
                          {t('recurring_warns', { count: c.warn })}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}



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


/**
 * Página dedicada de uma atividade. Mostra o evento como protagonista
 * (título, severidade, idade, link pro servidor) e renderiza um bloco
 * de contexto **específico ao tipo** logo abaixo.
 *
 * Por ruleId (quando kind=alert_opened/resolved):
 *   • load_high               → top processos por CPU + load avg
 *   • ram_high                → top processos por memória + uso atual
 *   • disk_critical/disk_high → tabela de filesystems
 *   • agent_offline           → quando foi visto pela última vez + comando pra debug
 *   • security_fail/warn      → embute o checklist do servidor
 *   • updates_*               → lista de pacotes pendentes
 * Por kind:
 *   • root_login              → detalhes da sessão + IP + comando pra revogar
 *   • snapshot_first          → resumo do snapshot inicial
 *   • agent_online            → quanto tempo ficou offline + último gap
 *
 * Quando não temos um renderer específico, mostra o `dataJson` cru
 * num bloco mono (debug-friendly + serve de cobertura).
 */
function ActivityDetailScreen({
  activityId,
  servers,
  onOpenServer,
  onBack,
}: {
  activityId: string;
  servers: ServerDTO[];
  onOpenServer: (dto: ServerDTO) => void;
  onBack: () => void;
}) {
  const [activity, setActivity] = useState<ActivityDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const now = useNowTick();

  useEffect(() => {
    setLoading(true);
    setError(null);
    api
      .getActivity(activityId)
      .then((a) => setActivity(a))
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoading(false));
  }, [activityId]);

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">carregando…</div>;
  }
  if (error || !activity) {
    return (
      <div className="p-5 max-w-2xl mx-auto w-full space-y-3">
        <Btn variant="ghost" size="sm" onClick={onBack}>
          <I.ChevronL size={12} /> voltar
        </Btn>
        <Card className="p-6 text-center">
          <div className="text-[14px] text-zinc-200 mb-1">atividade não encontrada</div>
          <p className="text-[12.5px] text-zinc-500">
            ela pode ter sido removida pelo job de purge ou o id é inválido.
          </p>
          {error && (
            <div className="mt-3 text-[12px] text-rose-300 font-mono">{error}</div>
          )}
        </Card>
      </div>
    );
  }

  const occurredMs = new Date(activity.occurredAt).getTime();
  const srv = servers.find((s) => s.id === activity.serverId) ?? null;
  const sevClass =
    activity.severity === 'crit'
      ? 'border-rose-500/30 bg-rose-500/10'
      : activity.severity === 'warn'
        ? 'border-amber-500/30 bg-amber-500/10'
        : activity.severity === 'ok'
          ? 'border-emerald-500/30 bg-emerald-500/10'
          : 'border-zinc-500/30 bg-white/[.03]';
  const sevLabel =
    activity.severity === 'crit'
      ? 'crítico'
      : activity.severity === 'warn'
        ? 'aviso'
        : activity.severity === 'ok'
          ? 'ok'
          : 'info';
  const ruleId = typeof activity.data?.ruleId === 'string' ? activity.data.ruleId : null;

  return (
    <div className="p-5 max-w-4xl mx-auto w-full space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <Btn variant="ghost" size="sm" onClick={onBack}>
          <I.ChevronL size={12} /> voltar
        </Btn>
        {srv && (
          <Btn variant="outline" size="sm" onClick={() => onOpenServer(srv)}>
            <I.Server size={12} /> abrir servidor
          </Btn>
        )}
      </div>

      {/* Header da atividade */}
      <Card className={`p-5 border ${sevClass}`}>
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-start gap-3 min-w-0">
            <StatusDot
              kind={
                activity.severity === 'crit'
                  ? 'crit'
                  : activity.severity === 'warn'
                    ? 'warn'
                    : activity.severity === 'ok'
                      ? 'ok'
                      : 'na'
              }
              size={10}
            />
            <div className="min-w-0">
              <h1 className="text-[18px] font-medium tracking-tight leading-tight">
                {activity.title}
              </h1>
              {activity.detail && (
                <p className="text-[13px] text-zinc-400 mt-1">{activity.detail}</p>
              )}
              <div className="text-[11.5px] font-mono text-zinc-500 mt-2 flex items-center gap-2 flex-wrap">
                <span className="px-1.5 py-0.5 rounded border hairline text-zinc-300">
                  {sevLabel}
                </span>
                <span>·</span>
                <span>{activity.kind}{ruleId ? ` · ${ruleId}` : ''}</span>
                <span>·</span>
                <span>há {formatAge(occurredMs, now)}</span>
                <span>·</span>
                <span>
                  {new Date(activity.occurredAt).toLocaleString('pt-BR')}
                </span>
              </div>
            </div>
          </div>
        </div>
        {srv && (
          <div className="mt-3 pt-3 border-t hairline flex items-center gap-2 text-[12.5px]">
            <I.Server size={12} className="text-zinc-500" />
            <span className="text-zinc-500">no servidor</span>
            <button
              type="button"
              onClick={() => onOpenServer(srv)}
              className="font-mono text-zinc-200 hover:text-[color:var(--accent)] inline-flex items-center gap-1"
            >
              {srv.label} <I.ArrowR size={11} />
            </button>
            <span className="text-zinc-500 font-mono text-[11.5px]">
              ({srv.hostname}{srv.port ? `:${srv.port}` : ''})
            </span>
          </div>
        )}
      </Card>

      {/* Conteúdo contextual */}
      <ActivityContext activity={activity} server={srv} />
    </div>
  );
}

/**
 * Renderiza o bloco contextual da atividade — varia por `kind` + `ruleId`.
 * Componente separado pra deixar o ramo grande fora do header e mais
 * fácil de estender com novos kinds.
 */
function ActivityContext({
  activity,
  server,
}: {
  activity: ActivityDTO;
  server: ServerDTO | null;
}) {
  if (!server) {
    return (
      <Card className="p-5 text-[12.5px] text-zinc-500">
        Servidor relacionado foi excluído. Sem contexto pra mostrar.
      </Card>
    );
  }
  const snap = server.latestSnapshot;
  const ruleId =
    typeof activity.data?.ruleId === 'string' ? activity.data.ruleId : null;

  // ── alert_opened / alert_resolved ──────────────────────────────────────
  if (activity.kind === 'alert_opened' || activity.kind === 'alert_resolved') {
    if (ruleId === 'load_high') {
      const procs = (snap?.processes ?? [])
        .slice()
        .sort((a, b) => b.cpuPct - a.cpuPct)
        .slice(0, 15);
      return (
        <Card className="overflow-hidden">
          <div className="px-4 h-11 border-b hairline flex items-center justify-between">
            <h2 className="text-[14px] font-medium">Top processos por CPU agora</h2>
            <span className="text-[11.5px] font-mono text-zinc-500">
              load 1m/5m/15m:{' '}
              <span className="text-zinc-300">
                {snap?.loadAvg1?.toFixed(2) ?? '—'} ·{' '}
                {snap?.loadAvg5?.toFixed(2) ?? '—'} ·{' '}
                {snap?.loadAvg15?.toFixed(2) ?? '—'}
              </span>
              {snap?.cpuCores != null && (
                <>
                  {' '}· <span className="text-zinc-400">{snap.cpuCores} cores</span>
                </>
              )}
            </span>
          </div>
          {procs.length === 0 ? (
            <div className="p-5 text-[12.5px] text-zinc-500 text-center">
              sem snapshot de processos disponível
            </div>
          ) : (
            <table className="w-full text-[12.5px]">
              <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
                <tr>
                  {['PID', 'USER', 'CPU%', 'MEM%', 'RSS', 'COMANDO'].map((h) => (
                    <th key={h} className="text-left font-medium px-3 py-2 border-b hairline">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {procs.map((p) => (
                  <tr key={p.pid} className="border-b hairline last:border-b-0">
                    <td className="px-3 py-1.5 font-mono tabnum text-zinc-300">{p.pid}</td>
                    <td className="px-3 py-1.5 font-mono text-zinc-400">{p.user}</td>
                    <td
                      className={`px-3 py-1.5 font-mono tabnum ${
                        p.cpuPct >= 50 ? 'text-rose-300' : p.cpuPct >= 20 ? 'text-amber-300' : 'text-zinc-300'
                      }`}
                    >
                      {p.cpuPct.toFixed(1)}
                    </td>
                    <td className="px-3 py-1.5 font-mono tabnum text-zinc-400">
                      {p.memPct.toFixed(1)}
                    </td>
                    <td className="px-3 py-1.5 font-mono tabnum text-zinc-400">
                      {(p.rssKB / 1024).toFixed(0)} MB
                    </td>
                    <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400 truncate max-w-[480px]">
                      {p.cmd}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      );
    }

    if (ruleId === 'ram_high') {
      const procs = (snap?.processes ?? [])
        .slice()
        .sort((a, b) => b.memPct - a.memPct)
        .slice(0, 15);
      const ramPct =
        snap?.ramTotalKB && snap?.ramUsedKB != null && snap.ramTotalKB > 0
          ? (snap.ramUsedKB / snap.ramTotalKB) * 100
          : null;
      return (
        <Card className="overflow-hidden">
          <div className="px-4 h-11 border-b hairline flex items-center justify-between">
            <h2 className="text-[14px] font-medium">Top processos por memória</h2>
            <span className="text-[11.5px] font-mono text-zinc-500">
              uso atual: <span className="text-zinc-300">{ramPct?.toFixed(0) ?? '—'}%</span>
              {snap?.ramUsedKB != null && snap?.ramTotalKB != null && (
                <>
                  {' '}({(snap.ramUsedKB / 1024 / 1024).toFixed(1)} /{' '}
                  {(snap.ramTotalKB / 1024 / 1024).toFixed(1)} GB)
                </>
              )}
            </span>
          </div>
          {procs.length === 0 ? (
            <div className="p-5 text-[12.5px] text-zinc-500 text-center">
              sem snapshot de processos disponível
            </div>
          ) : (
            <table className="w-full text-[12.5px]">
              <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
                <tr>
                  {['PID', 'USER', 'MEM%', 'RSS', 'CPU%', 'COMANDO'].map((h) => (
                    <th key={h} className="text-left font-medium px-3 py-2 border-b hairline">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {procs.map((p) => (
                  <tr key={p.pid} className="border-b hairline last:border-b-0">
                    <td className="px-3 py-1.5 font-mono tabnum text-zinc-300">{p.pid}</td>
                    <td className="px-3 py-1.5 font-mono text-zinc-400">{p.user}</td>
                    <td
                      className={`px-3 py-1.5 font-mono tabnum ${
                        p.memPct >= 30 ? 'text-rose-300' : p.memPct >= 10 ? 'text-amber-300' : 'text-zinc-300'
                      }`}
                    >
                      {p.memPct.toFixed(1)}
                    </td>
                    <td className="px-3 py-1.5 font-mono tabnum text-zinc-400">
                      {(p.rssKB / 1024).toFixed(0)} MB
                    </td>
                    <td className="px-3 py-1.5 font-mono tabnum text-zinc-400">
                      {p.cpuPct.toFixed(1)}
                    </td>
                    <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400 truncate max-w-[480px]">
                      {p.cmd}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      );
    }

    if (ruleId === 'disk_critical' || ruleId === 'disk_high') {
      const fs = (snap?.filesystems ?? []).slice().sort((a, b) => {
        const aP = a.totalKB ? a.usedKB / a.totalKB : 0;
        const bP = b.totalKB ? b.usedKB / b.totalKB : 0;
        return bP - aP;
      });
      return (
        <Card className="overflow-hidden">
          <div className="px-4 h-11 border-b hairline flex items-center justify-between">
            <h2 className="text-[14px] font-medium">Filesystems do servidor</h2>
            <span className="text-[11.5px] font-mono text-zinc-500">
              {fs.length} montados
            </span>
          </div>
          <table className="w-full text-[12.5px]">
            <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
              <tr>
                {['Mount', 'FS', 'Usado', 'Total', 'Uso'].map((h) => (
                  <th key={h} className="text-left font-medium px-3 py-2 border-b hairline">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {fs.map((f) => {
                const pct = f.totalKB ? (f.usedKB / f.totalKB) * 100 : 0;
                return (
                  <tr key={f.mount} className="border-b hairline last:border-b-0">
                    <td className="px-3 py-1.5 font-mono text-zinc-300">{f.mount}</td>
                    <td className="px-3 py-1.5 font-mono text-zinc-500">{f.fs}</td>
                    <td className="px-3 py-1.5 font-mono tabnum text-zinc-400">
                      {(f.usedKB / 1024 / 1024).toFixed(1)} GB
                    </td>
                    <td className="px-3 py-1.5 font-mono tabnum text-zinc-400">
                      {(f.totalKB / 1024 / 1024).toFixed(1)} GB
                    </td>
                    <td className="px-3 py-1.5 w-32">
                      <UtilBar pct={pct} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      );
    }

    if (ruleId === 'reboot_required') {
      const pkgs = snap?.rebootRequiredPkgs ?? [];
      return (
        <Card className="p-5 space-y-3">
          <h2 className="text-[14px] font-medium">Reboot pendente</h2>
          <div className="text-[13px] text-zinc-300 leading-relaxed">
            Uma atualização foi aplicada e está aguardando reinício pra ser ativada
            (geralmente kernel, glibc ou OpenSSL). Enquanto o servidor não for
            reiniciado, ele continua usando a versão antiga em memória — inclusive
            patches de segurança.
          </div>
          {pkgs.length > 0 && (
            <div>
              <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1.5">
                Pacotes que pediram reboot ({pkgs.length})
              </div>
              <div className="rounded-md border hairline bg-white/[.02] px-3 py-2 max-h-48 overflow-auto">
                {pkgs.map((p) => (
                  <div key={p} className="font-mono text-[12px] text-zinc-300 py-0.5">
                    {p}
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="text-[12.5px] text-zinc-400 leading-relaxed">
            Pra aplicar em janela de manutenção, no servidor:
          </div>
          <pre className="rounded-md border hairline bg-[#070709] p-3 text-[12px] font-mono text-zinc-200 overflow-x-auto">
            sudo reboot
          </pre>
          <div className="text-[11.5px] text-zinc-500">
            Uptime atual:{' '}
            <span className="font-mono text-zinc-300">
              {snap?.uptimeSec != null ? fmtUptime(snap.uptimeSec) : '—'}
            </span>
          </div>
        </Card>
      );
    }
    if (ruleId === 'agent_offline') {
      return (
        <Card className="p-5 space-y-3">
          <h2 className="text-[14px] font-medium">Status do agent</h2>
          <div className="text-[13px] text-zinc-300 leading-relaxed">
            O agent parou de enviar heartbeat. Último contato:{' '}
            <span className="font-mono text-zinc-200">
              {server.agent.lastSeenAt
                ? new Date(server.agent.lastSeenAt).toLocaleString('pt-BR')
                : 'nunca'}
            </span>{' '}
            ({server.agent.version ?? 'versão desconhecida'}).
          </div>
          <div className="text-[12.5px] text-zinc-400 leading-relaxed">
            Acesse o servidor por SSH e veja se o timer do systemd está ativo:
          </div>
          <pre className="rounded-md border hairline bg-[#070709] p-3 text-[12px] font-mono text-zinc-200 overflow-x-auto">
            sudo systemctl status scenter-tick.timer scenter-worker.service
          </pre>
        </Card>
      );
    }

    if (ruleId === 'security_fail' || ruleId === 'security_warn') {
      return <ServerSecurityTab serverId={server.id} osRelease={snap?.osRelease ?? null} />;
    }

    // Fallback genérico pra alertas sem renderer dedicado
    return (
      <Card className="p-5 space-y-2">
        <div className="text-[13px] text-zinc-300">
          {activity.detail ?? 'Sem contexto adicional registrado.'}
        </div>
        <div className="text-[11.5px] font-mono text-zinc-500">
          rule: {ruleId ?? '(sem id)'} · severidade {String(activity.data?.severity ?? '?')}
        </div>
      </Card>
    );
  }

  // ── root_login ─────────────────────────────────────────────────────────
  if (activity.kind === 'root_login') {
    const at = String(activity.data?.at ?? activity.occurredAt);
    const via = String(activity.data?.via ?? '?');
    const from = String(activity.data?.from ?? '');
    const status = String(activity.data?.status ?? '?');
    return (
      <Card className="p-5 space-y-3">
        <h2 className="text-[14px] font-medium">Detalhes do login</h2>
        <table className="text-[13px]">
          <tbody className="[&>tr>td]:py-1 [&>tr>td:first-child]:text-zinc-500 [&>tr>td:first-child]:pr-4">
            <tr>
              <td>Quando</td>
              <td className="font-mono text-zinc-200">
                {new Date(at).toLocaleString('pt-BR')}
              </td>
            </tr>
            <tr>
              <td>Canal</td>
              <td className="font-mono text-zinc-200">{via}</td>
            </tr>
            <tr>
              <td>Origem</td>
              <td className="font-mono text-zinc-200">{from || '(local)'}</td>
            </tr>
            <tr>
              <td>Status</td>
              <td className="font-mono text-zinc-200">{status}</td>
            </tr>
          </tbody>
        </table>
        <div className="text-[12px] text-zinc-500 pt-2 border-t hairline">
          Se não foi você, no servidor:
        </div>
        <pre className="rounded-md border hairline bg-[#070709] p-3 text-[12px] font-mono text-zinc-200 overflow-x-auto">
          {`# encerra sessões ativas do root
sudo who -u  &&  sudo pkill -KILL -u root --signal HUP
# revisa o auth.log
sudo journalctl -u sshd --since "1 hour ago"`}
        </pre>
      </Card>
    );
  }

  // ── cpanel_update_available ────────────────────────────────────────────
  if (activity.kind === 'cpanel_update_available') {
    return <CpanelUpdateActivityCard activity={activity} server={server} />;
  }

  // ── snapshot_first / agent_online ──────────────────────────────────────
  if (activity.kind === 'snapshot_first' || activity.kind === 'agent_online') {
    return (
      <Card className="p-5 space-y-2 text-[13px] text-zinc-300">
        <p>
          {activity.kind === 'snapshot_first'
            ? 'Esta foi a primeira coleta enviada por este servidor depois do agent ser instalado.'
            : 'O agent voltou a reportar depois de um período offline.'}
        </p>
        {activity.detail && <p className="text-zinc-500 text-[12.5px]">{activity.detail}</p>}
        <p className="text-[12px] text-zinc-500 pt-2 border-t hairline">
          Sem ação necessária — informativo.
        </p>
      </Card>
    );
  }

  // ── Fallback: data cru ─────────────────────────────────────────────────
  return (
    <Card className="p-5 space-y-2">
      <div className="text-[14px] text-zinc-300 mb-1">payload bruto</div>
      <pre className="rounded-md border hairline bg-[#070709] p-3 text-[12px] font-mono text-zinc-200 overflow-x-auto">
        {JSON.stringify(activity.data ?? {}, null, 2)}
      </pre>
    </Card>
  );
}

/**
 * Página de ajuda — documenta tudo que o sCenter faz, organizado em
 * seções com TOC lateral fixo. Conteúdo embutido (sem fetch) porque é
 * editorial que evolui junto com o código — versionar com o release
 * evita "doc desatualizada vs feature nova".
 *
 * Busca: filtro client-side baseado em `keywords` declarados por seção.
 * Navegação por anchor: `/help#cpanel-upgrade` rola pra seção certa,
 * usado pelo componente `<HelpLink anchor>` em todo lugar da app.
 */
const HelpFilterContext = createContext<{
  query: string;
  activeCategory: string | null;
  activeTopic: string | null;
}>({ query: '', activeCategory: null, activeTopic: null });

/** Labels human-friendly dos sections (espelha o que está no <HelpSection>). */
const SECTION_LABELS: Record<string, string> = {
  novidades: 'Novidades',
  comecando: 'Começando',
  servidores: 'Servidores',
  agent: 'Agent',
  'painel-whm': 'Painel WHM/Plesk',
  monitoramento: 'Monitoramento',
  alertas: 'Alertas',
  atividades: 'Atividades',
  vulnerabilidades: 'Vulnerabilidades (CVE)',
  'cve-glossario': 'O que é CVE',
  'kev-glossario': 'O que é CISA KEV',
  'advisory-glossario': 'O que é Advisory (USN/RHSA/DSA)',
  hardening: 'Hardening (audit)',
  'cve-feeds-admin': 'CVE Feeds (admin)',
  atualizacoes: 'Atualizações',
  'cpanel-upgrade': 'Upgrade cPanel',
  terminal: 'Terminal',
  agendado: 'Comandos agendados',
  proxy: 'Proxy outbound',
  probes: 'Probes de conectividade',
  atalhos: 'Atalhos & URLs',
  troubleshooting: 'Troubleshooting',
};

function HelpScreen({
  category,
  topic,
}: {
  category: string | null;
  topic: string | null;
}) {
  // Sem categoria → índice (grade de categorias + busca global).
  if (!category) {
    return <HelpIndex />;
  }

  const cat = HELP_CATEGORIES.find((c) => c.slug === category);
  if (!cat) {
    return <HelpNotFound slug={category} />;
  }

  // Topic dado: renderiza UMA seção sozinha (página dedicada).
  // Topic undefined: renderiza a página da categoria com cards de seções.
  if (topic) {
    if (!cat.sections.includes(topic)) {
      return <HelpTopicNotFound category={cat} topic={topic} />;
    }
    return <HelpTopicPage category={cat} topic={topic} />;
  }
  return <HelpCategoryPage category={cat} />;
}

/**
 * Página de categoria — mostra CARDS das seções, não conteúdo inline.
 * Click num card vai pra `/help/<cat>/<section>`.
 */
function HelpCategoryPage({ category: cat }: { category: HelpCategory }) {
  const { t } = useTranslation('help');
  const navigate = (href: string) => {
    window.history.pushState({}, '', href);
    window.dispatchEvent(new PopStateEvent('popstate'));
  };
  const catLabel = t(`categories.${cat.slug}.label`, { defaultValue: cat.label });
  const catDesc = t(`categories.${cat.slug}.description`, { defaultValue: cat.description });
  return (
    <div className="p-5 max-w-5xl mx-auto w-full">
      <div className="mb-4">
        <div className="flex items-center gap-2 text-[12px] text-zinc-500 mb-2">
          <a
            href="/help"
            onClick={(e) => {
              e.preventDefault();
              navigate('/help');
            }}
            className="hover:text-zinc-200"
          >
            {t('breadcrumb.root')}
          </a>
          <I.ChevronR size={11} />
          <span className="text-zinc-300">{catLabel}</span>
        </div>
        <h1 className="text-[26px] font-medium tracking-tight">{catLabel}</h1>
        <p className="text-[13px] text-zinc-500 mt-1">{catDesc}</p>
      </div>

      <HelpTranslationBanner />

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {cat.sections.map((sid) => (
          <button
            key={sid}
            type="button"
            onClick={() => navigate(`/help/${cat.slug}/${sid}`)}
            className="text-left p-4 rounded-lg border hairline bg-white/[.02] hover:bg-white/[.04] transition-colors group"
          >
            <div className="flex items-center justify-between gap-2 mb-1">
              <h2 className="text-[15px] font-medium text-zinc-100">
                {t(`sections.${sid}`, { defaultValue: SECTION_LABELS[sid] ?? sid })}
              </h2>
              <I.ChevronR
                size={12}
                className="text-zinc-500 group-hover:text-zinc-300 transition-colors"
              />
            </div>
            <p className="text-[12px] text-zinc-500 line-clamp-2">
              {HELP_SECTION_KEYWORDS[sid]?.split(' ').slice(0, 10).join(', ') || '—'}
            </p>
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Banner mostrado em páginas de help quando o idioma ativo não é pt-BR.
 * Avisa que o conteúdo do artigo ainda está em português enquanto a
 * tradução completa não rola. Não bloqueia leitura — é um info banner.
 *
 * Decisão: traduzir o CHROME (categorias, breadcrumbs, navegação, busca)
 * antes do conteúdo é melhor UX que esperar tudo perfeito — o user
 * navega no idioma dele e lê o artigo em pt se precisar.
 */
function HelpTranslationBanner() {
  const { t, i18n } = useTranslation('help');
  if (i18n.language === 'pt-BR') return null;
  return (
    <div className="mb-4 rounded-md border border-amber-500/30 bg-amber-500/[.07] p-3">
      <div className="text-[12px] font-medium text-amber-200 mb-0.5">
        {t('translation_banner.title')}
      </div>
      <div className="text-[12px] text-amber-100/80 leading-relaxed">
        {t('translation_banner.body')}
      </div>
    </div>
  );
}

function HelpTopicNotFound({
  category,
  topic,
}: {
  category: HelpCategory;
  topic: string;
}) {
  const { t } = useTranslation('help');
  const catLabel = t(`categories.${category.slug}.label`, { defaultValue: category.label });
  return (
    <div className="p-5 max-w-3xl mx-auto w-full">
      <Card className="p-5 text-center">
        <div className="text-[14px] text-zinc-200">
          <span dangerouslySetInnerHTML={{ __html: t('topic_not_found.message_html', { topic }) }} />
          <a
            href={`/help/${category.slug}`}
            onClick={(e) => {
              e.preventDefault();
              window.history.pushState({}, '', `/help/${category.slug}`);
              window.dispatchEvent(new PopStateEvent('popstate'));
            }}
            className="text-[color:var(--accent)] hover:underline"
          >
            {catLabel}
          </a>
          .
        </div>
      </Card>
    </div>
  );
}

/**
 * Página de tópico (1 seção) — renderiza só o `<HelpSection>` daquele
 * id, com breadcrumb completo + navegação prev/next entre tópicos da
 * mesma categoria. O contexto define `activeTopic`, que faz todas as
 * outras seções retornarem null.
 */
function HelpTopicPage({
  category: cat,
  topic,
}: {
  category: HelpCategory;
  topic: string;
}) {
  const { t } = useTranslation('help');
  const idx = cat.sections.indexOf(topic);
  const prev = idx > 0 ? cat.sections[idx - 1] : null;
  const next = idx < cat.sections.length - 1 ? cat.sections[idx + 1] : null;
  const navigate = (href: string) => {
    window.history.pushState({}, '', href);
    window.dispatchEvent(new PopStateEvent('popstate'));
  };
  const catLabel = t(`categories.${cat.slug}.label`, { defaultValue: cat.label });
  const topicLabel = t(`sections.${topic}`, { defaultValue: SECTION_LABELS[topic] ?? topic });

  // Scroll pra topo no mount (URL trocou de tópico).
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [topic]);

  return (
    <div className="p-5 max-w-4xl mx-auto w-full">
      <div className="mb-4">
        <div className="flex items-center gap-2 text-[12px] text-zinc-500 mb-2 flex-wrap">
          <a
            href="/help"
            onClick={(e) => {
              e.preventDefault();
              navigate('/help');
            }}
            className="hover:text-zinc-200"
          >
            {t('breadcrumb.root')}
          </a>
          <I.ChevronR size={11} />
          <a
            href={`/help/${cat.slug}`}
            onClick={(e) => {
              e.preventDefault();
              navigate(`/help/${cat.slug}`);
            }}
            className="hover:text-zinc-200"
          >
            {catLabel}
          </a>
          <I.ChevronR size={11} />
          <span className="text-zinc-300">{topicLabel}</span>
        </div>
      </div>

      <HelpTranslationBanner />

      <HelpFilterContext.Provider
        value={{ query: '', activeCategory: cat.slug, activeTopic: topic }}
      >
        <article className="space-y-6">
          <HelpAllSections />
        </article>
      </HelpFilterContext.Provider>

      {/* Prev/Next */}
      <div className="mt-10 pt-5 border-t hairline grid grid-cols-2 gap-3">
        {prev ? (
          <button
            type="button"
            onClick={() => navigate(`/help/${cat.slug}/${prev}`)}
            className="text-left p-3 rounded-md border hairline hover:bg-white/[.025] transition-colors flex items-center gap-2"
          >
            <I.ChevronL size={14} className="text-zinc-500 shrink-0" />
            <div className="min-w-0">
              <div className="text-[11px] uppercase tracking-wider text-zinc-500 font-mono">
                {t('topic_nav.prev')}
              </div>
              <div className="text-[13px] text-zinc-200 truncate">
                {t(`sections.${prev}`, { defaultValue: SECTION_LABELS[prev] ?? prev })}
              </div>
            </div>
          </button>
        ) : (
          <div />
        )}
        {next ? (
          <button
            type="button"
            onClick={() => navigate(`/help/${cat.slug}/${next}`)}
            className="text-left p-3 rounded-md border hairline hover:bg-white/[.025] transition-colors flex items-center gap-2 justify-end"
          >
            <div className="min-w-0 text-right">
              <div className="text-[11px] uppercase tracking-wider text-zinc-500 font-mono">
                {t('topic_nav.next')}
              </div>
              <div className="text-[13px] text-zinc-200 truncate">
                {t(`sections.${next}`, { defaultValue: SECTION_LABELS[next] ?? next })}
              </div>
            </div>
            <I.ChevronR size={14} className="text-zinc-500 shrink-0" />
          </button>
        ) : (
          <div />
        )}
      </div>
    </div>
  );
}

/**
 * Render-all wrapper — usado pelo `HelpTopicPage`. As seções abaixo
 * fazem self-filter via context: só a `activeTopic` retorna conteúdo,
 * todas as outras viram null. Mantém o JSX original em um único lugar.
 */
function HelpAllSections() {
  return <HelpScreenContent />;
}

/**
 * Conteúdo bruto de TODAS as seções da página de ajuda. Cada `<HelpSection>`
 * faz self-filter via contexto — só renderiza se `id === activeTopic`.
 * Mantém o JSX em um lugar só pra editar sem duplicar.
 */
function HelpScreenContent() {
  return (
    <>
          <HelpSection id="novidades" title="Novidades">
            <p>
              Histórico das mudanças recentes do sCenter. Itens mais recentes no topo. Pra ver o
              que mudou desde a última vez que você usou, role daqui pra baixo até reconhecer.
            </p>
            <div className="space-y-3">
              {CHANGELOG.map((entry) => (
                <div
                  key={entry.version}
                  className="rounded-md border hairline bg-white/[.02] p-3"
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-medium text-zinc-100">
                        v{entry.version}
                      </span>
                      {entry.tag && (
                        <span
                          className={`text-[10.5px] uppercase tracking-wider px-1.5 py-0.5 rounded ring-1 ${
                            entry.tag === 'feature'
                              ? 'bg-emerald-500/10 ring-emerald-500/30 text-emerald-300'
                              : entry.tag === 'fix'
                                ? 'bg-amber-500/10 ring-amber-500/30 text-amber-300'
                                : 'bg-zinc-500/10 ring-zinc-500/30 text-zinc-300'
                          }`}
                        >
                          {entry.tag}
                        </span>
                      )}
                    </div>
                    <span className="text-[11.5px] font-mono text-zinc-500">{entry.date}</span>
                  </div>
                  <div className="text-[13px] text-zinc-200 mb-1">{entry.title}</div>
                  <ul className="list-disc list-inside text-[12.5px] text-zinc-400 space-y-0.5">
                    {entry.items.map((it, i) => (
                      <li key={i}>{it}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </HelpSection>

          <HelpSection id="comecando" title="Começando">
            <p>
              O sCenter monitora servidores Linux — com cPanel, Plesk, ou agent-only. O fluxo
              típico em 3 passos:
            </p>
            <ol className="list-decimal list-inside space-y-1.5 pl-2">
              <li>
                Adicione o servidor em <kbd>Servidores → Adicionar</kbd> informando label e
                hostname.
              </li>
              <li>
                Instale o agent rodando o comando bash exibido após o cadastro (1 linha, copy &
                paste). O agent é um shell script, sem dependências exóticas.
              </li>
              <li>
                Em ~60s o primeiro snapshot chega e o servidor aparece online no dashboard.
              </li>
            </ol>
            <Callout>
              Se o servidor for cPanel ou Plesk, você pode <strong>opcionalmente</strong> adicionar
              um API token do painel pra coletar dados extras (contas, certificados, DNS, etc.).
              Não é obrigatório — o agent já dá conta da maior parte.
            </Callout>
          </HelpSection>

          <HelpSection id="servidores" title="Servidores">
            <p>
              A lista principal de servidores (página inicial e <kbd>/servers</kbd>) mostra cada
              host com bolinha de status, OS/painel detectado, CPU%, RAM%, Disco%, e — se houver
              patch nova do cPanel publicada — um chip âmbar{' '}
              <span className="font-mono text-amber-300">→ versão.X.Y</span>.
            </p>
            <h3>Adicionar</h3>
            <p>
              Clique <strong>Adicionar servidor</strong> no topo. Campos:
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <strong>Label</strong> — nome amigável (aparece em tudo).
              </li>
              <li>
                <strong>Hostname</strong> — FQDN ou IP. Pra cPanel, use o hostname público.
              </li>
              <li>
                <strong>Grupo</strong> (opcional) — pra organizar por cliente/ambiente.
              </li>
              <li>
                Credenciais WHM (opcional, agent-first é OK).
              </li>
            </ul>
            <h3>Editar / Excluir</h3>
            <p>
              Botão <strong>Editar</strong> no header do server detail. Você pode mudar label,
              hostname, grupo, porta/usuário WHM e flag de TLS insecure. Trocar API token tem fluxo
              separado (<strong>Adicionar token</strong>) com validação de live ping. <strong>Excluir</strong>{' '}
              remove snapshots, tasks, alertas, atividades — cascade total.
            </p>
          </HelpSection>

          <HelpSection id="agent" title="Agent">
            <p>
              O agent é um script bash (<span className="font-mono">/opt/scenter/agent.sh</span>)
              executado via systemd. A cada ~60s ele coleta um snapshot do host e envia
              autenticado via token único.
            </p>
            <h3>Coleta inclui</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>CPU, RAM, swap, load average, disco, filesystems</li>
              <li>Interfaces de rede + ping latency</li>
              <li>Top processos (CPU e memória)</li>
              <li>Serviços systemd ativos</li>
              <li>Versão cPanel/Plesk e principais checks de segurança</li>
              <li>Pacotes pendentes de update (apt/dnf/zypper)</li>
              <li>Logins do root (via <span className="font-mono">last -F root</span>)</li>
              <li>Estado de reboot pendente (needrestart, dnf-utils, etc.)</li>
            </ul>
            <h3>Auto-update</h3>
            <p>
              O agent verifica a versão dele a cada tick contra o backend. Quando há versão nova,
              baixa, valida assinatura básica (shebang + AGENT_VERSION), substitui e reinicia.
              Você nunca precisa SSH no servidor pra atualizar o agent — toda atualização do
              sCenter chega sozinha em ~60s.
            </p>
            <h3>Reinstalar</h3>
            <p>
              Botão <strong>Reinstalar</strong> no header do server. Útil se o systemd unit
              quebrou, mudou de hostname, ou só pra ter certeza do estado. O comando rola o mesmo
              <span className="font-mono"> install.sh</span> via curl|bash.
            </p>
          </HelpSection>

          <HelpSection id="painel-whm" title="Painel WHM/Plesk">
            <p>
              Pra servidores cPanel ou Plesk você pode gravar um API token. Isso habilita:
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>Listar contas/domínios diretamente do WHM (aba <strong>Contas</strong>)</li>
              <li>Versões PHP instaladas + handler em uso (aba <strong>PHP</strong>)</li>
              <li>Certificados SSL com expiração (aba <strong>SSL</strong>)</li>
              <li>IPs adicionais</li>
              <li>Plesk SSO Login (gera link assinado de uso único)</li>
            </ul>
            <p>
              <strong>cPanel</strong>: WHM → Home → Development → Manage API Tokens. <strong>Plesk</strong>:
              passa <span className="font-mono">cli</span> ou usa key gerado pelo admin do Plesk.
            </p>
            <p>
              O sCenter <strong>valida o token na hora</strong> com um probe <span className="font-mono">version</span>
              antes de gravar. Se a credencial falhar, você vê a mensagem na mesma janela —
              nenhum dado quebrado entra no banco.
            </p>
          </HelpSection>

          <HelpSection id="monitoramento" title="Monitoramento">
            <p>
              Cada servidor tem aba <strong>Gráficos</strong> com séries históricas das métricas
              principais (CPU, RAM, load, disco, ping, conexões). Default janela 3h, ajustável.
              Lacunas no gráfico = agent estava offline ou WHM API timed out — não é interpolação
              mentirosa, mostra honestamente os gaps.
            </p>
            <p>
              A página <strong>Home</strong> consolida visão de todos os servidores: contagem
              total, alertas ativos por severidade, lista resumida com utilização agora, e o
              feed <strong>Atividade Recente</strong>.
            </p>
          </HelpSection>

          <HelpSection id="alertas" title="Alertas">
            <p>
              O sCenter roda um <strong>threshold engine</strong> em cima de cada snapshot que
              chega. Regras embutidas (com severidades):
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <strong>load_high</strong> (warn/crit): load 5min &gt; 1× cores → warn; &gt; 2×
                → crit.
              </li>
              <li>
                <strong>ram_high</strong> (warn/crit): RAM% &gt; 85% / 95%.
              </li>
              <li>
                <strong>disk_high</strong> (warn) e <strong>disk_critical</strong> (crit):
                qualquer FS &gt; 80% / 90%.
              </li>
              <li>
                <strong>agent_offline</strong> (warn/crit): sem heartbeat &gt; 5 / 15 min.
              </li>
              <li>
                <strong>security_*</strong>: checks do audit (shadow perms, fail2ban, ssh,
                firewall, etc.).
              </li>
              <li>
                <strong>updates_pending</strong>: pacotes com CVE crítico pendente.
              </li>
              <li>
                <strong>cpanel_outdated</strong>: nova patch publicada no mesmo tier do cPanel.
              </li>
              <li>
                <strong>reboot_required</strong>: needrestart/dnf-needs-restarting aponta reboot.
              </li>
            </ul>
            <p>
              Alertas se resolvem sozinhos quando o problema some no próximo snapshot. Cada
              transição abre/fecha uma entrada no feed de Atividade.
            </p>
          </HelpSection>

          <HelpSection id="atividades" title="Atividades">
            <p>
              Feed cronológico append-only de eventos relevantes: novos logins do root, alertas
              abertos/resolvidos, agent online/offline, 1ª coleta, reboot necessário, nova versão
              do cPanel. Cada atividade tem página própria (URL permanente) com renderização
              específica por tipo:
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <strong>load_high</strong> → top processos por CPU + load avg do momento.
              </li>
              <li>
                <strong>ram_high</strong> → top processos por memória + uso atual.
              </li>
              <li>
                <strong>disk_*</strong> → tabela de filesystems.
              </li>
              <li>
                <strong>agent_offline</strong> → diagnóstico + comando pra debug local.
              </li>
              <li>
                <strong>security_*</strong> → embute o checklist do servidor.
              </li>
              <li>
                <strong>root_login</strong> → detalhes da sessão + IP + comando pra revogar.
              </li>
              <li>
                <strong>cpanel_update_available</strong> → versão atual → nova + botão "Aplicar
                upgrade pelo sCenter".
              </li>
            </ul>
            <p>
              <strong>Retenção</strong>: configurável (dias e/ou número máximo de linhas). Job de
              purge roda 1×/h.
            </p>
          </HelpSection>

          <HelpSection id="vulnerabilidades" title="Vulnerabilidades (CVE)">
            <p>
              Página <strong>Vulnerabilidades</strong> (na sidebar) mostra CVEs ativas
              nos pacotes instalados dos seus servidores, agrupadas por servidor e
              ordenadas por severidade. É o "moment of magic" do sCenter: você loga e
              vê <em>exatamente</em> o que precisa patchear pra evitar o próximo ataque.
            </p>
            <h3>Como o sCenter detecta cada vulnerabilidade</h3>
            <ol className="list-decimal list-inside pl-2 space-y-1">
              <li>
                Agent reporta a cada ~1h os <strong>pacotes pendentes de update</strong>{' '}
                (output do <span className="font-mono">apt list --upgradable</span> /{' '}
                <span className="font-mono">dnf check-update</span>).
              </li>
              <li>
                sCenter cruza esse pacote contra <strong>advisories oficiais da distro</strong>{' '}
                (Ubuntu USN, RedHat RHSA, Debian DSA) — cada advisory diz "fix de
                CVE-X é a versão Y do pacote Z".
              </li>
              <li>
                Se a versão instalada for <strong>menor</strong> que a versão fixada AND a
                fixada estiver disponível no repo (apt/dnf consegue aplicar) → finding aberto.
              </li>
              <li>
                Cruza com <strong>CISA KEV</strong>: se o CVE está sendo explorado no
                mundo real, finding ganha selo <span className="font-mono text-rose-300">🚨 KEV</span>{' '}
                e sobe pro topo da fila.
              </li>
              <li>
                Quando o pacote é atualizado e some da lista de pendências, o finding
                vira <span className="font-mono">resolved</span> automaticamente.
              </li>
            </ol>
            <h3>Cores e prioridade</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <span className="font-mono text-rose-300">🚨 KEV</span> — vermelho intenso.
                <strong> Patche hoje.</strong> Tem ataque ativo no mundo real (CISA confirma).
              </li>
              <li>
                <span className="font-mono text-rose-300">⨯ critical</span> — CVSS ≥ 9.0,
                RCE remoto ou bypass crítico. Janela curta antes de virar KEV.
              </li>
              <li>
                <span className="font-mono text-orange-300">▲ high</span> — CVSS 7.0–8.9. Patche
                na próxima janela de manutenção.
              </li>
              <li>
                <span className="font-mono text-amber-300">medium</span> — CVSS 4.0–6.9. Patche
                no próximo ciclo.
              </li>
            </ul>
            <h3>Como corrigir</h3>
            <p>
              Click no finding abre o drawer com comando exato pra colar no terminal — ex:{' '}
              <span className="font-mono">apt-get install --only-upgrade openssh-server</span>.
              Você pode rodar via aba <strong>Terminal</strong> do servidor (sCenter executa
              via agent), ou aplicar TODOS os updates de segurança de uma vez via
              <strong> Atualizações → aplicar security updates</strong>.
            </p>
            <p>
              Findings de kernel exigem <strong>reboot</strong> após o update. O sCenter
              detecta isso e mostra o aviso <span className="font-mono">reboot pendente</span>{' '}
              no detalhe do servidor.
            </p>
          </HelpSection>

          <HelpSection id="cve-glossario" title="O que é CVE">
            <p>
              <strong>CVE</strong> (Common Vulnerabilities and Exposures) é o identificador
              público padrão pra uma vulnerabilidade de segurança em software. Cada CVE tem
              ID no formato <span className="font-mono">CVE-YYYY-NNNN</span> e é mantido pela{' '}
              <a
                href="https://www.cve.org/"
                target="_blank"
                rel="noreferrer"
                className="underline hover:text-zinc-300"
              >
                MITRE
              </a>{' '}
              + enriquecido pelo{' '}
              <a
                href="https://nvd.nist.gov/"
                target="_blank"
                rel="noreferrer"
                className="underline hover:text-zinc-300"
              >
                NVD
              </a>{' '}
              (NIST).
            </p>
            <h3>O que vem num CVE</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <strong>Descrição técnica</strong> da falha (ex: "buffer overflow no parser X
                permite RCE remoto autenticado").
              </li>
              <li>
                <strong>CVSS v3.1</strong>: score 0.0–10.0 que mede gravidade (vetor de ataque,
                complexidade, privilégios, impacto). O sCenter usa esse score pra derivar
                severity: <span className="font-mono">critical</span> (≥9), <span className="font-mono">high</span> (≥7),
                <span className="font-mono"> medium</span> (≥4), <span className="font-mono">low</span> (&gt;0).
              </li>
              <li>
                <strong>CPE</strong>: lista de pacotes/versões afetadas (formato{' '}
                <span className="font-mono">cpe:2.3:a:vendor:product:version:...</span>).
              </li>
              <li>
                <strong>References</strong>: links pra advisories, exploits públicos, patches.
              </li>
            </ul>
            <h3>Por que CVE sozinho não basta</h3>
            <p>
              O CVE descreve a falha em abstrato. Ele NÃO diz "no Ubuntu 22.04 esse bug foi
              fixado no pacote <span className="font-mono">openssh-server 8.9p1-3ubuntu0.10</span>".
              Por isso o sCenter cruza CVE com <strong>advisories de distro</strong> (USN/RHSA/DSA)
              — eles trazem o "fix verde claro" pra cada release da distro.
            </p>
          </HelpSection>

          <HelpSection id="kev-glossario" title="O que é CISA KEV">
            <p>
              <strong>KEV</strong> = Known Exploited Vulnerabilities. É um catálogo mantido
              pela{' '}
              <a
                href="https://www.cisa.gov/known-exploited-vulnerabilities-catalog"
                target="_blank"
                rel="noreferrer"
                className="underline hover:text-zinc-300"
              >
                CISA
              </a>{' '}
              (US Cybersecurity Agency) listando CVEs que estão sendo{' '}
              <strong>exploradas ATIVAMENTE</strong> em ataques no mundo real — não em PoC,
              não em teoria, mas em incidentes confirmados.
            </p>
            <h3>Por que isso importa muito</h3>
            <p>
              Um CVE crítico com CVSS 9.8 pode passar meses ou anos sem nunca ser explorado.
              Um CVE médio com CVSS 6.0 pode ser o vetor usado em um surto de ransomware na
              semana seguinte ao disclosure. O catálogo KEV cruza essas duas realidades —
              é a lista do que está <strong>matando empresas agora</strong>.
            </p>
            <h3>Como o sCenter trata</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                Sincroniza o catálogo KEV inteiro a cada hora (~1.500 entradas, todas as
                CVEs ativamente exploradas desde 2021).
              </li>
              <li>
                Quando um finding bate em CVE do KEV, ganha <strong>override de severity</strong>
                — sempre vira <span className="font-mono text-rose-300">critical</span> no display,
                mesmo se o CVSS for menor.
              </li>
              <li>
                O selo <span className="font-mono text-rose-300">🚨 KEV</span> aparece em todos
                os lugares: KPI da home, lista de findings, drawer de detalhe.
              </li>
            </ul>
            <p>
              <strong>Regra prática:</strong> KEV pendente = patche hoje. Não amanhã.
            </p>
          </HelpSection>

          <HelpSection id="advisory-glossario" title="O que é Advisory (USN/RHSA/DSA)">
            <p>
              Distro security advisory é o documento oficial da distribuição (Ubuntu, RedHat,
              Debian, etc.) dizendo <em>"esses CVEs foram patcheados, aqui está o fix"</em>.
              É a fonte que cruza "vulnerabilidade abstrata" com "pacote concreto do seu
              sistema".
            </p>
            <h3>Os três que o sCenter ingere hoje</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <strong>USN</strong> — Ubuntu Security Notice. Formato{' '}
                <span className="font-mono">USN-XXXX-Y</span>. Cobre Ubuntu (jammy 22.04,
                noble 24.04, etc.). Fonte:{' '}
                <a
                  href="https://ubuntu.com/security/notices"
                  target="_blank"
                  rel="noreferrer"
                  className="underline hover:text-zinc-300"
                >
                  ubuntu.com/security/notices
                </a>
                .
              </li>
              <li>
                <strong>RHSA</strong> — RedHat Security Advisory. Formato{' '}
                <span className="font-mono">RHSA-YYYY:NNNN</span>. Cobre RHEL, Rocky Linux,
                AlmaLinux, CentOS Stream, Oracle Linux (todos compartilham o mesmo errata
                stream). Fonte:{' '}
                <a
                  href="https://access.redhat.com/security/security-updates"
                  target="_blank"
                  rel="noreferrer"
                  className="underline hover:text-zinc-300"
                >
                  access.redhat.com/security
                </a>
                .
              </li>
              <li>
                <strong>DSA</strong> — Debian Security Advisory. Formato{' '}
                <span className="font-mono">DSA-XXXX-Y</span>. Cobre Debian estável
                (bookworm, bullseye). Fonte:{' '}
                <a
                  href="https://www.debian.org/security/"
                  target="_blank"
                  rel="noreferrer"
                  className="underline hover:text-zinc-300"
                >
                  debian.org/security
                </a>
                .
              </li>
            </ul>
            <h3>O que cada advisory carrega</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <strong>CVEs cobertos</strong> — uma advisory geralmente patcheia vários
                CVEs do mesmo pacote de uma vez.
              </li>
              <li>
                <strong>Versão fixada por release</strong> — ex: "bookworm: openssh 8.4p1-5+deb12u3,
                bullseye: 8.4p1-5+deb11u3". Cada release tem sua versão própria com o backport.
              </li>
              <li>
                <strong>Severity do vendor</strong> — RedHat classifica como{' '}
                <span className="font-mono">Critical/Important/Moderate/Low</span>. Ubuntu não
                tem severity própria (deriva do CVE). Debian também não.
              </li>
            </ul>
            <h3>Por que mais de uma fonte é necessário</h3>
            <p>
              O matcher do sCenter NÃO usaria advisories se confiasse só no NVD: o NVD diz
              "OpenSSH 8.9 tem CVE-X", mas não sabe que o Ubuntu 22.04 já backportou o fix
              no pacote <span className="font-mono">8.9p1-3ubuntu0.10</span>. Sem advisory,
              alertaríamos esse server como vulnerável quando ele já está patcheado —
              falso-positivo em escala. Com advisory, sabemos exatamente a versão segura
              pra cada release.
            </p>
          </HelpSection>

          <HelpSection id="cve-feeds-admin" title="CVE Feeds (admin)">
            <p>
              Página <strong>Administração → CVE Feeds</strong> controla a sincronização das
              fontes de vulnerabilidade. Só admin global vê.
            </p>
            <h3>Fontes</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <strong>NVD</strong> (NIST) — catálogo central de CVEs com CVSS e descrição.
                Rate limit: 5 req/30s sem API key, 50 req/30s com key. Pegue a chave grátis
                em{' '}
                <a
                  href="https://nvd.nist.gov/developers/request-an-api-key"
                  target="_blank"
                  rel="noreferrer"
                  className="underline hover:text-zinc-300"
                >
                  nvd.nist.gov/developers
                </a>
                .
              </li>
              <li>
                <strong>CISA KEV</strong> — catálogo de exploração ativa. Sem auth.
                Sincronização inteira a cada hora (~2MB, &lt;10s).
              </li>
              <li>
                <strong>Ubuntu USN</strong> — sem auth, paginado newest-first.
              </li>
              <li>
                <strong>RedHat Errata</strong> — sem auth, endpoint hydra com filtro por data.
              </li>
              <li>
                <strong>Debian DSA</strong> — parser do arquivo canonical no salsa GitLab.
              </li>
            </ul>
            <h3>Configuração</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <strong>API Key NVD</strong> — opcional mas recomendada (backfill 365d sem
                key leva ~25min, com key ~5min). Salva criptografada no banco, nunca
                devolvida pela API.
              </li>
              <li>
                <strong>Sync automático</strong> — kill switch global. Útil em dev/staging.
              </li>
              <li>
                <strong>Intervalo</strong> — frequência do loop (default 60 min, recomendado).
              </li>
              <li>
                <strong>Backfill inicial</strong> — quantos dias puxar no primeiro run
                (default 365).
              </li>
              <li>
                <strong>Sincronizar agora</strong> — dispara um sync manual em background +
                roda matcher em todos os servidores depois.
              </li>
            </ul>
            <h3>Auditoria</h3>
            <p>
              Cada execução é logada em <span className="font-mono">CveIngestLog</span> com{' '}
              <em>items fetched / inserted / updated / lastModEndDate / error</em>. A tabela
              "Últimos syncs" mostra os 12 mais recentes — pra debug rápido quando um feed
              começa a falhar.
            </p>
          </HelpSection>

          <HelpSection id="hardening" title="Hardening (audit de configuração)">
            <p>
              <strong>Hardening</strong> é diferente de CVE: aqui o problema não é bug em
              pacote, é <strong>configuração insegura</strong> do servidor (ex: SSH com login
              por senha, /etc/shadow com permissão errada, fail2ban faltando, root via SSH
              permitido). Não tem feed externo — o sCenter define o checklist e o agent
              roda local.
            </p>
            <p>
              O agent roda esse audit a cada ~10 minutos e marca cada check como{' '}
              <span className="font-mono text-emerald-300">ok</span>,{' '}
              <span className="font-mono text-amber-300">aviso</span>,{' '}
              <span className="font-mono text-rose-300">vulnerável</span> ou{' '}
              <span className="font-mono text-zinc-400">n/d</span>. Visão consolidada na aba{' '}
              <strong>Hardening</strong> (sidebar global) e detalhe por servidor na sub-aba{' '}
              <strong>Segurança</strong>.
            </p>
            <h3>Fixes automáticos (safeAutomate)</h3>
            <p>
              Checks marcados como seguros pra automação ganham botão{' '}
              <strong>Aplicar fix</strong>. Tools disponíveis:
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <span className="font-mono">sec_fix_shadow_perms</span> — chmod 640
                /etc/shadow.
              </li>
              <li>
                <span className="font-mono">sec_fix_sudoers_perms</span> — chmod 440
                /etc/sudoers (valida com visudo -c antes).
              </li>
              <li>
                <span className="font-mono">sec_install_fail2ban</span> — instala + enable + start
                via gerenciador da distro.
              </li>
              <li>
                <span className="font-mono">sec_install_unattended_upgrades</span> — apt-only
                (Debian/Ubuntu).
              </li>
            </ul>
            <h3>Checks NÃO automatizados (risco de lockout)</h3>
            <p>
              SSH root login, SSH password auth, SSH port, firewall enable, UID 0 extras — esses
              ficam só com botão <strong>Ver comando</strong> que mostra o snippet pra OS detectado
              (apt/dnf/zypper). Você roda manualmente em janela de manutenção.
            </p>
          </HelpSection>

          <HelpSection id="atualizacoes" title="Atualizações de pacote">
            <p>
              Aba <strong>Atualizações</strong> no server detail. Lista pacotes pendentes com filtro,
              destaque pra CVEs críticos, e botão <strong>Aplicar atualizações</strong> (com
              confirmação dupla — digite o nome do server pra confirmar).
            </p>
            <p>
              O comando real depende da distro: <span className="font-mono">apt-get -y upgrade</span>,
              <span className="font-mono"> dnf -y upgrade</span>,{' '}
              <span className="font-mono">zypper --non-interactive update</span>. Timeout duro
              30min. Stream live no terminal modal.
            </p>
          </HelpSection>

          <HelpSection id="cpanel-upgrade" title="Upgrade cPanel (upcp)">
            <p>
              Quando aparece o badge âmbar{' '}
              <span className="font-mono text-amber-300">→ 11.X.Y.Z</span> na coluna OS/Painel:
              o cPanel publicou uma patch nova no <strong>mesmo tier</strong> que você está. Pra
              aplicar:
            </p>
            <ol className="list-decimal list-inside pl-2 space-y-1.5">
              <li>
                Abre o server detail → botão laranja <strong>Atualizar cPanel</strong> no header.
              </li>
              <li>
                Modal de confirmação (15-60 min, reinicia serviços, recomendar janela de
                manutenção).
              </li>
              <li>
                <strong>Sim, aplicar agora</strong> → terminal abre mostrando{' '}
                <span className="font-mono">/scripts/upcp --force</span> ao vivo.
              </li>
              <li>
                Pode fechar a janela — <strong>roda em background</strong>. Volta no header e
                clica em <strong>Acompanhar upgrade · há Xmin</strong> pra reabrir.
              </li>
            </ol>
            <h3>Tier (MAJOR.MINOR) é crítico</h3>
            <p>
              cPanel versiona <span className="font-mono">11.MAJOR.MINOR.PATCH</span>. O par{' '}
              <span className="font-mono">MAJOR.MINOR</span> identifica o tier (LTS, STABLE,
              RELEASE, CURRENT). <span className="font-mono">upcp</span> só anda dentro do tier
              configurado em <span className="font-mono">cpupdate.conf</span>. Por isso o sCenter
              agrupa por tier — só sugere updates que o upcp consegue aplicar. Pra mudar de tier
              (ex.: 132.0 → 132.1), vá em <strong>WHM → Update Preferences</strong>.
            </p>
            <h3>Sobrevive a restart do agent</h3>
            <p>
              O upcp é tocado com <span className="font-mono">setsid nohup</span> — sessão própria,
              sobrevive se o agent morrer no meio. Tem PID file e log fixos (
              <span className="font-mono">/var/run/scenter-cpanel-upgrade.pid</span>,{' '}
              <span className="font-mono">/var/log/scenter-cpanel-upgrade.log</span>). Se você
              disparar de novo enquanto está rodando, ele entra em modo <strong>reattach</strong>:
              streama o log existente sem respawnar.
            </p>
            <h3>Travou?</h3>
            <p>
              Se o upcp pendurar (típico em{' '}
              <span className="font-mono">find_outdated_services --auto</span>), use a aba{' '}
              <strong>Terminal</strong> pra diagnosticar:
            </p>
            <pre className="rounded-md border hairline bg-[#070709] p-3 text-[12px] font-mono text-zinc-200 overflow-x-auto">
{`ps -eo pid,stat,etime,cmd | grep -E 'upcp|find_outdated' | grep -v grep
pkill -9 -f find_outdated_services
tail -50 /var/cpanel/logs/cpupdate.*.log`}
            </pre>
            <p>
              Depois clique em <strong>cancelar task</strong> no rodapé do terminal modal pra
              destravar o sCenter. Watchdog auto-expira tasks &quot;claimed&quot; &gt; 90 min.
            </p>
          </HelpSection>

          <HelpSection id="terminal" title="Terminal">
            <p>
              Aba <strong>Terminal</strong> no server detail (só aparece quando tem agent
              instalado). Permite rodar comandos bash custom via tool{' '}
              <span className="font-mono">run_shell</span>. Não é um shell interativo: cada
              execução é uma task isolada (sem stdin, sem PTY, sem ANSI colors).
            </p>
            <h3>Uso</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>Textarea pro comando, atalho <kbd>Ctrl/⌘+Enter</kbd> pra executar.</li>
              <li>Timeout configurável 1-7200s (default 300).</li>
              <li>
                Output streamado ao vivo, auto-scroll inteligente (não atrapalha se você rolou pra
                cima ler).
              </li>
              <li>Histórico em memória da sessão (últimos 20) — click reabre o log.</li>
            </ul>
            <h3>Limitações conscientes</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                Sem stdin: <span className="font-mono">apt install</span> sem{' '}
                <span className="font-mono">-y</span> trava até timeout. Sempre use flags
                non-interactive.
              </li>
              <li>
                Sem PTY: <span className="font-mono">top</span>/<span className="font-mono">htop</span>{' '}
                não funcionam. Use <span className="font-mono">ps</span>,{' '}
                <span className="font-mono">vmstat</span>, etc.
              </li>
              <li>
                Sem state entre comandos:{' '}
                <span className="font-mono">cd /var && ls</span> precisa estar na mesma linha.
              </li>
            </ul>
          </HelpSection>

          <HelpSection id="agendado" title="Comandos agendados">
            <p>
              Na mesma aba Terminal, section <strong>Agendamentos</strong>. Cria comandos
              recorrentes gerenciados pelo sCenter (sem mexer no crontab do servidor). Útil pra
              healthchecks, limpeza periódica, rotation de logs, snapshots de status, etc.
            </p>
            <p>
              Cron 5-field UTC. Presets clicáveis (5min, 15min, hourly, daily 03:00/06:00 UTC,
              weekly). Cada agendamento mostra última execução, próximo disparo, uptime visual
              (verde/vermelho/cinza pausado), botões <strong>Executar / Pausar / Editar / Excluir</strong>.
            </p>
            <Callout tone="info">
              Cron é em UTC. Pra rodar diário às 06:00 BRT (UTC−3), use{' '}
              <span className="font-mono">0 9 * * *</span>.
            </Callout>
          </HelpSection>

          <HelpSection id="proxy" title="Proxy outbound">
            <p>
              Configure um proxy HTTP ou SOCKS5 (ex.: webshare.io) pra fazer probes saindo de um
              IP diferente do seu. Útil pra:
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>Confirmar se o servidor responde "de fora" (do ponto de vista público).</li>
              <li>Não queimar o IP da sua VPS em alvos com rate-limit.</li>
              <li>
                Testar firewall específico (se ping via proxy passa mas a coleta direta falha →
                IP allowlist no servidor).
              </li>
            </ul>
            <h3>HTTP vs SOCKS5</h3>
            <p>
              HTTP (CONNECT): simples, funciona pra qualquer HTTPS. SOCKS5: roteia DNS pelo proxy
              também (mais anônimo) e suporta protocolos não-HTTP. Pra ping HTTPS, ambos servem —
              use o que o webshare entregou.
            </p>
            <h3>Botão Testar</h3>
            <p>
              Antes de salvar você pode testar com os valores do form. O probe usa{' '}
              <span className="font-mono">api.ipify.org</span> e devolve o <strong>IP visto</strong>{' '}
              — se for diferente do IP da sua VPS, o tráfego passou pelo proxy ✓.
            </p>
            <Callout tone="warn">
              Senha tratada como secret. Quando salva, a API só devolve <span className="font-mono">hasPassword: boolean</span>.
              Pra trocar, redigite. Pra limpar, botão dedicado.
            </Callout>
          </HelpSection>

          <HelpSection id="backups" title="Backups">
            <p>
              A tela de Backups consolida a matriz <strong>conta × dia</strong> dos jobs de backup
              do cPanel (e, futuramente, de outros painéis). Cada célula mostra o estado do backup
              daquela conta no dia correspondente: <strong>verde</strong> = backup íntegro,{' '}
              <strong>amarelo</strong> = backup com aviso (parcial / atraso), <strong>vermelho</strong>{' '}
              = falha, <strong>cinza</strong> = ainda não rodou ou conta nova.
            </p>
            <h3>De onde vêm os dados</h3>
            <p>
              O agent lê o estado do <span className="font-mono">/usr/local/cpanel/whostmgr/docroot/cgi/backup/</span>{' '}
              e o resultado dos jobs do WHM (Backup Configuration → Daily/Weekly/Monthly). Para
              painéis sem integração nativa, o estado fica como "aguardando integração" — você
              continua vendo o servidor e a lista de contas, mas a matriz só popula quando o painel
              suportado estiver presente.
            </p>
            <h3>Filtros</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>Por servidor (multi-select)</li>
              <li>Por janela de tempo (7 / 14 / 30 dias)</li>
              <li>Só com problemas (esconde verdes)</li>
            </ul>
            <Callout tone="warn">
              Backup é o último plano B. Mesmo com tudo verde, faça <strong>restore-teste</strong>{' '}
              periodicamente em conta sandbox — backup que nunca foi restaurado não conta como
              backup.
            </Callout>
          </HelpSection>

          <HelpSection id="probes" title="Probes de conectividade">
            <p>
              Aba <strong>Conectividade</strong> no server detail. Cria probes HTTP agendados que
              saem do backend pelo proxy, gravando time-series de latência. Cada probe tem:
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>Target URL (preset chips: 443 / WHM 2087 / Plesk 8443 / cPanel 2083).</li>
              <li>Cron (mesmo formato dos comandos agendados).</li>
              <li>Timeout 1-60s.</li>
              <li>Gráfico de latência com janela 1h / 3h / 12h / 24h / 7d.</li>
              <li>Uptime % calculado em cima da janela escolhida.</li>
              <li>Botão <strong>Pingar agora</strong> que fura a fila.</li>
            </ul>
            <p>
              <strong>Retenção</strong> 30 dias por probe. Erros viram pontos no banco (gap no
              gráfico + mensagem inline) — sem invisibilidade silenciosa.
            </p>
          </HelpSection>

          <HelpSection id="atalhos" title="Atalhos & URLs">
            <h3>Atalhos de teclado</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <kbd>Ctrl/⌘+K</kbd> — alterna entre Landing e Dashboard.
              </li>
              <li>
                <kbd>Ctrl/⌘+Enter</kbd> — executa comando no Terminal tab.
              </li>
              <li>
                <kbd>Esc</kbd> — fecha modais.
              </li>
            </ul>
            <h3>URLs permanentes</h3>
            <p>
              Toda navegação reflete na URL (History API), então você pode favoritar/compartilhar
              links diretos:
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1 font-mono text-[12.5px]">
              <li>/ — home</li>
              <li>/servers</li>
              <li>/servers/&lt;cuid&gt; — server detail</li>
              <li>/servers/&lt;cuid&gt;/terminal — abre direto na aba</li>
              <li>/activities/&lt;cuid&gt; — atividade específica</li>
              <li>/security · /monitoring · /alerts · /backups · /settings · /help</li>
            </ul>
          </HelpSection>

          <HelpSection id="troubleshooting" title="Troubleshooting">
            <h3>Agent offline mas o servidor está ligado</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                SSH no servidor →{' '}
                <span className="font-mono">systemctl status scenter-agent</span>
              </li>
              <li>
                Veja o log:{' '}
                <span className="font-mono">journalctl -u scenter-agent -n 100</span>
              </li>
              <li>
                Conectividade outbound:{' '}
                <span className="font-mono">curl -v https://app.scenter.cloud/api/health</span>
              </li>
              <li>
                Token quebrou? Botão <strong>Reinstalar</strong> regenera o agent com novo token.
              </li>
            </ul>

            <h3>Task "claimed" pra sempre</h3>
            <p>
              Acontece quando o agent é reiniciado no meio (típico durante{' '}
              <span className="font-mono">upcp</span> ou{' '}
              <span className="font-mono">apt upgrade</span> com restart de serviços). Use o botão{' '}
              <strong>cancelar task</strong> no terminal modal ou aguarde o watchdog (auto-expira
              tasks &gt; 90 min).
            </p>

            <h3>Ping via proxy devolve HTTP 407</h3>
            <p>
              Auth do proxy falhou — credencial incorreta no webshare ou senha não enviada.
              Confira no painel do webshare e redigite no campo Password antes de Salvar.
            </p>

            <h3>Badge "atualizar para" do cPanel não some após upgrade</h3>
            <p>
              Confira se a versão alvo realmente corresponde ao seu tier (MAJOR.MINOR igual à
              instalada). Se não corresponder, o sCenter sugeriu errado — reporta o bug. Caso
              contrário, espere ~60s pro próximo snapshot do agent reportar a nova versão.
            </p>

            <h3>"Payload inválido" ao aplicar fix de segurança</h3>
            <p>
              Quase sempre desincronização frontend/backend após deploy. Force reload com{' '}
              <kbd>Ctrl+Shift+R</kbd>.
            </p>
          </HelpSection>
    </>
  );
}

/**
 * Keywords pra busca por seção. Edite aqui pra ajustar match — termos que
 * o usuário pode digitar mas não aparecem literalmente no título.
 */
const HELP_SECTION_KEYWORDS: Record<string, string> = {
  novidades: 'changelog versão release update mudanças histórico v0',
  comecando: 'começar começar fluxo onboarding install setup primeiro passo',
  servidores: 'lista hosts adicionar excluir editar label hostname',
  agent: 'install.sh systemd token bash snapshot heartbeat agente coleta',
  'painel-whm': 'whmapi cpanel plesk token api credencial directadmin',
  monitoramento: 'metricas gráfico cpu ram disco load chart history',
  alertas: 'threshold rule warning critical severidade engine notificação',
  atividades: 'feed eventos histórico root login activity timeline atividade recente',
  vulnerabilidades: 'cve vulnerabilidade nvd kev critical alta media pacote findings ransomware patch',
  'cve-glossario': 'cve glossário definição o que é common vulnerabilities exposures mitre nvd cvss',
  'kev-glossario': 'kev cisa known exploited vulnerability catálogo exploração ativa zero-day',
  'advisory-glossario': 'advisory usn rhsa dsa ubuntu redhat debian aviso seguranca patch fix',
  hardening: 'hardening audit fail2ban shadow sudoers chmod fix vulnerável checklist configuração',
  'cve-feeds-admin': 'admin nvd api key cisa kev backfill sync sources catálogo importar',
  atualizacoes: 'apt dnf zypper packages cve patch update pacotes upgrade',
  'cpanel-upgrade': 'upcp tier lts stable release current major minor patch travou cpanel',
  terminal: 'shell bash run_shell comando manual exec exec',
  agendado: 'cron scheduled jobs recurring tasks recorrente periodico tarefa',
  proxy: 'webshare socks5 http authentication tunel autenticação outbound',
  probes: 'ping http latencia uptime probe time-series gráfico latência conectividade',
  atalhos: 'shortcut keyboard hotkey url permanente link favorito permalink',
  troubleshooting: 'problema erro debug fix diagnóstico travou pendurado offline help',
};

/**
 * Changelog visual da página de Ajuda. Adicione entradas no TOPO conforme
 * shipping. Mantenha conciso — links pras seções relevantes acoplam doc.
 */
interface ChangelogEntry {
  version: string;
  date: string;
  title: string;
  tag?: 'feature' | 'fix' | 'chore';
  items: string[];
}

const CHANGELOG: ChangelogEntry[] = [
  {
    version: '0.9.0',
    date: '2026-05-18',
    title: 'CVE pipeline + página de Vulnerabilidades',
    tag: 'feature',
    items: [
      'Nova página /vulnerabilities — CVEs em pacotes do sistema, agrupadas por servidor + ordenadas por severidade',
      'Selo 🚨 CISA KEV em vermelho intenso quando a vulnerabilidade está sendo explorada no mundo real',
      'Drawer de detalhe com link pro NVD, advisory oficial (USN/RHSA/DSA) e comando shell pronto pra colar',
      'Ingest automático de feeds: NVD + CISA KEV + Ubuntu USN + RedHat Errata + Debian DSA (loop horário)',
      'Matcher cruza pacotes pendentes do agent com advisories da distro (Ubuntu, RHEL, Debian) — fix verde claro',
      'Admin → CVE Feeds: API key do NVD, kill switch, sync manual, log de ingestões',
      'KPI "CVEs pendentes" na home substitui card "Certs em 30 dias" mockado',
      'Novas seções de Ajuda: glossário (CVE / KEV / Advisory) + Vulnerabilidades + CVE Feeds',
      'Sidebar separa "Vulnerabilidades" (CVE em pacotes) de "Hardening" (audit de configuração)',
    ],
  },
  {
    version: '0.8.0',
    date: '2026-05-14',
    title: 'Suporte & Ajuda + busca + changelog',
    tag: 'feature',
    items: [
      'Nova página /help com 17 seções cobrindo todas as features',
      'Busca client-side por palavra-chave (keywords curados por seção)',
      'Ícone (?) contextual nos cabeçalhos das principais features',
      'TOC lateral fixo + URL permanente com anchor (/help#cpanel-upgrade)',
    ],
  },
  {
    version: '0.7.9',
    date: '2026-05-14',
    title: 'Probes via proxy + upgrade cPanel robusto',
    tag: 'feature',
    items: [
      'Nova aba "Conectividade" — probes HTTP agendados via proxy com gráfico de latência (até 7d)',
      'Configuração de proxy outbound (webshare HTTP/SOCKS5)',
      'Botão "Ping via proxy" no header do servidor + endpoint /servers/:id/proxy-probe',
      'cpanel_upgrade roda detached (setsid+nohup) — sobrevive a restart do agent',
      'Reattach automático: clicar "Atualizar cPanel" durante upcp em curso reusa a sessão',
      'Watchdog auto-expira tasks "claimed" > 90 min (limpa zumbis)',
      'Botão "cancelar task" no terminal modal pra destravar manualmente',
    ],
  },
  {
    version: '0.7.8',
    date: '2026-05-14',
    title: 'Terminal + comandos agendados',
    tag: 'feature',
    items: [
      'Aba "Terminal" no server detail — run_shell custom via agent',
      'Histórico de comandos da sessão (últimos 20)',
      'Section "Agendamentos" pra cron gerenciado pelo sCenter (sem mexer no crontab do servidor)',
      'Presets de cron clicáveis (5min, 15min, hourly, daily, weekly)',
    ],
  },
  {
    version: '0.7.7',
    date: '2026-05-14',
    title: 'Atualizar cPanel pelo sCenter',
    tag: 'feature',
    items: [
      'Botão "Atualizar cPanel" no header quando há patch nova disponível',
      'Tool cpanel_upgrade (/scripts/upcp --force) com stream live de log',
      'Atividade dedicada cpanel_update_available no feed',
      'Edição de metadados do servidor (label, hostname, grupo, port, user)',
    ],
  },
  {
    version: '0.7.6',
    date: '2026-05-13',
    title: 'Fixes automáticos de segurança',
    tag: 'feature',
    items: [
      'sec_fix_shadow_perms, sec_fix_sudoers_perms, sec_install_fail2ban, sec_install_unattended_upgrades',
      'Comandos manuais customizados por OS (apt/dnf/zypper/alpine)',
      'Status "vulnerável" em vez de "falha" (semântica mais clara)',
    ],
  },
  {
    version: '0.7.0',
    date: '2026-05-12',
    title: 'Multi-tenant + Postgres + cuid',
    tag: 'chore',
    items: [
      'Migração SQLite → Postgres 17 com workspaceId em todos os modelos',
      'IDs públicos viraram cuid (URLs permanentes)',
      'Brand accent + favicon dinâmico configurável',
      'SMTP integrado (mail.baby)',
    ],
  },
];

/**
 * Índice de Ajuda — grade de cards de categoria + busca global que
 * navega direto pra section certa quando match único.
 */
function HelpIndex() {
  const { t } = useTranslation('help');
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();

  // Busca global: lista todas as sections que matcham, com chip de
  // categoria + link direto. Quando 1 só resultado, sugere ENTER pra ir.
  //
  // Recalcula labels com base no `t` ativo — depende da linguagem, então
  // entra como dep do useMemo.
  const allSections = useMemo(() => {
    const out: Array<{ id: string; label: string; categorySlug: string; categoryLabel: string }> =
      [];
    for (const cat of HELP_CATEGORIES) {
      for (const sid of cat.sections) {
        out.push({
          id: sid,
          label: t(`sections.${sid}`, { defaultValue: SECTION_LABELS[sid] ?? sid }),
          categorySlug: cat.slug,
          categoryLabel: t(`categories.${cat.slug}.label`, { defaultValue: cat.label }),
        });
      }
    }
    return out;
  }, [t]);

  const matches = useMemo(() => {
    if (!q) return [] as typeof allSections;
    return allSections.filter((s) => {
      const kw = (HELP_SECTION_KEYWORDS[s.id] ?? '').toLowerCase();
      return (
        s.id.includes(q) || s.label.toLowerCase().includes(q) || kw.includes(q)
      );
    });
  }, [q, allSections]);

  const navigate = (href: string) => {
    window.history.pushState({}, '', href);
    window.dispatchEvent(new PopStateEvent('popstate'));
  };

  return (
    <div className="p-5 max-w-5xl mx-auto w-full">
      <div className="mb-4">
        <h1 className="text-[26px] font-medium tracking-tight">{t('index.title')}</h1>
        <p className="text-[13px] text-zinc-500 mt-1">{t('index.subtitle')}</p>
      </div>

      <div className="mb-6 relative">
        <I.Search
          size={14}
          className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none"
        />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && matches.length > 0) {
              const m = matches[0]!;
              navigate(`/help/${m.categorySlug}#${m.id}`);
            }
          }}
          placeholder={t('index.search_placeholder')}
          spellCheck={false}
          className="w-full rounded-md border hairline bg-[#070709] text-zinc-100 pl-9 pr-9 py-2 text-[13px] outline-none focus:ring-1 focus:ring-amber-500/40"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 grid place-items-center rounded text-zinc-500 hover:text-zinc-200 hover:bg-white/[.05]"
            aria-label={t('index.search_clear')}
          >
            <I.X size={12} />
          </button>
        )}
      </div>

      {q ? (
        <div className="space-y-1.5">
          <div className="text-[11.5px] text-zinc-500 font-mono mb-2">
            {t('index.search_results', { count: matches.length })}
            {matches.length > 0 && (
              <span className="ml-2 text-zinc-600">{t('index.search_enter_hint')}</span>
            )}
          </div>
          {matches.length === 0 ? (
            <Card className="p-4 text-[12.5px] text-zinc-500">
              {t('index.search_empty', { query })}
            </Card>
          ) : (
            matches.map((m) => (
              <button
                key={`${m.categorySlug}-${m.id}`}
                type="button"
                onClick={() => navigate(`/help/${m.categorySlug}#${m.id}`)}
                className="w-full text-left px-3 py-2 rounded-md border hairline hover:bg-white/[.025] flex items-center gap-3"
              >
                <span className="text-[10.5px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded bg-white/[.04] text-zinc-400">
                  {m.categoryLabel}
                </span>
                <span className="text-[13px] text-zinc-100 truncate flex-1">{m.label}</span>
                <I.ChevronR size={11} className="text-zinc-500" />
              </button>
            ))
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {HELP_CATEGORIES.map((cat) => (
            <button
              key={cat.slug}
              type="button"
              onClick={() => navigate(`/help/${cat.slug}`)}
              className="text-left p-4 rounded-lg border hairline bg-white/[.02] hover:bg-white/[.04] transition-colors"
            >
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <h2 className="text-[15px] font-medium text-zinc-100">
                  {t(`categories.${cat.slug}.label`, { defaultValue: cat.label })}
                </h2>
                <I.ChevronR size={12} className="text-zinc-500" />
              </div>
              <p className="text-[12.5px] text-zinc-400 leading-relaxed mb-2.5">
                {t(`categories.${cat.slug}.description`, { defaultValue: cat.description })}
              </p>
              <div className="flex flex-wrap gap-1">
                {cat.sections.map((sid) => (
                  <span
                    key={sid}
                    className="text-[11px] px-1.5 py-0.5 rounded bg-white/[.04] text-zinc-400 ring-1 ring-white/[.04]"
                  >
                    {t(`sections.${sid}`, { defaultValue: SECTION_LABELS[sid] ?? sid })}
                  </span>
                ))}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function HelpNotFound({ slug }: { slug: string }) {
  const { t } = useTranslation('help');
  return (
    <div className="p-5 max-w-3xl mx-auto w-full">
      <Card className="p-5 text-center">
        <div
          className="text-[14px] text-zinc-200"
          dangerouslySetInnerHTML={{ __html: t('category_not_found.message_html', { slug }) }}
        />
        <p className="text-[12.5px] text-zinc-500 mt-1">
          {t('category_not_found.valid_categories')}{' '}
          {HELP_CATEGORIES.map((c, i) => (
            <Fragment key={c.slug}>
              {i > 0 && ', '}
              <a
                href={`/help/${c.slug}`}
                onClick={(e) => {
                  e.preventDefault();
                  window.history.pushState({}, '', `/help/${c.slug}`);
                  window.dispatchEvent(new PopStateEvent('popstate'));
                }}
                className="text-[color:var(--accent)] hover:underline"
              >
                {t(`categories.${c.slug}.label`, { defaultValue: c.label })}
              </a>
            </Fragment>
          ))}
          .
        </p>
      </Card>
    </div>
  );
}

function HelpSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  const { query, activeCategory } = useContext(HelpFilterContext);
  // Filtro de categoria — só renderiza se a section pertence à categoria
  // ativa. Quando `activeCategory=null` (índice), retorna null também
  // (índice não usa HelpSection inline, usa HelpIndex).
  if (activeCategory) {
    const cat = categoryOfSection(id);
    if (cat !== activeCategory) return null;
  } else {
    return null;
  }
  if (query) {
    const kw = (HELP_SECTION_KEYWORDS[id] ?? '').toLowerCase();
    const haystack = `${id} ${title} ${kw}`.toLowerCase();
    if (!haystack.includes(query)) return null;
  }
  return (
    <section id={id} className="scroll-mt-6">
      <h2 className="text-[18px] font-medium tracking-tight mb-3 pb-2 border-b hairline flex items-center gap-2">
        <a href={`#${id}`} className="text-zinc-500 hover:text-zinc-300" aria-hidden>
          #
        </a>
        {title}
      </h2>
      <div className="space-y-3 text-[13.5px] text-zinc-300 leading-relaxed help-prose">
        {children}
      </div>
    </section>
  );
}

function Callout({
  children,
  tone = 'info',
}: {
  children: ReactNode;
  tone?: 'info' | 'warn';
}) {
  const cls =
    tone === 'warn'
      ? 'border-amber-500/30 bg-amber-500/10 text-amber-100'
      : 'border-zinc-500/30 bg-white/[.03] text-zinc-300';
  return (
    <div className={`rounded-md border p-3 text-[12.5px] ${cls}`}>{children}</div>
  );
}

function ChangePasswordCard() {
  const { t } = useTranslation('settings');
  const { logout } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(false);
    if (!current || !next || !confirm) {
      setError(t('password.errors.fill_all'));
      return;
    }
    if (next.length < 8) {
      setError(t('password.errors.min8'));
      return;
    }
    if (next !== confirm) {
      setError(t('password.errors.mismatch'));
      return;
    }
    if (next === current) {
      setError(t('password.errors.same_as_current'));
      return;
    }
    setSubmitting(true);
    try {
      await api.changePassword(current, next);
      setSuccess(true);
      setCurrent('');
      setNext('');
      setConfirm('');
      // Force re-login with the new password. Brief pause so the user reads
      // the success message before the login screen replaces this view.
      setTimeout(() => {
        void logout();
      }, 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card className="p-5">
      <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-3">{t('password.title')}</div>
      <form onSubmit={submit} className="space-y-3">
        <div>
          <div className="text-[10.5px] uppercase tracking-wider text-zinc-500 mb-1">{t('password.current')}</div>
          <input
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent"
          />
        </div>
        <div>
          <div className="text-[10.5px] uppercase tracking-wider text-zinc-500 mb-1">{t('password.new')}</div>
          <input
            type="password"
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent"
          />
          <div className="text-[10.5px] text-zinc-500 mt-1 font-mono">{t('password.hint_min8')}</div>
        </div>
        <div>
          <div className="text-[10.5px] uppercase tracking-wider text-zinc-500 mb-1">{t('password.confirm')}</div>
          <input
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent"
          />
        </div>

        {error && (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
            {error}
          </div>
        )}
        {success && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[12.5px] text-emerald-200 font-mono">
            {t('password.success')}
          </div>
        )}

        <div className="pt-1 flex justify-end">
          <Btn type="submit" variant="primary" size="md" disabled={submitting} onClick={() => undefined}>
            {submitting ? t('password.submitting') : t('password.submit')}
          </Btn>
        </div>
      </form>
    </Card>
  );
}

/**
 * SignOutEverywhereCard — botão pra revogar TODAS as sessões deste user.
 *
 * Caso de uso: sCenter aberto no notebook de casa, no celular, num
 * computador esquecido — clique aqui e tudo morre. Usa o cutoff em
 * Redis (sessionStore) que rejeita refreshes anteriores; access tokens
 * de outros devices viram pó no próximo refresh (em até 15min).
 *
 * Sem confirmação tipo "tem certeza?" porque a ação é benigna: o pior
 * que acontece é precisar fazer login de novo. Dois cliques pra dar
 * conforto: 1 pra "Sair de todos" e 1 pra confirmar (botão muda).
 */
function SignOutEverywhereCard() {
  const { t } = useTranslation('settings');
  const { logoutAll } = useAuth();
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onClick = async () => {
    if (!confirming) {
      setConfirming(true);
      // auto-reset depois de 5s se o user não confirmar — evita
      // botão "armado" permanente.
      window.setTimeout(() => setConfirming(false), 5000);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await logoutAll();
      // AuthContext já limpou user → App vai pra Login.
    } catch (err) {
      setError(err instanceof Error ? err.message : t('account.signout_all.error_generic'));
      setSubmitting(false);
      setConfirming(false);
    }
  };

  return (
    <Card>
      <div className="flex items-start justify-between gap-6">
        <div className="flex-1">
          <h3 className="text-[14px] font-medium text-zinc-100">
            {t('account.signout_all.title')}
          </h3>
          <p className="mt-1.5 text-[13px] text-zinc-400 leading-relaxed max-w-md">
            {t('account.signout_all.body')}
          </p>
          {error && (
            <p className="mt-2 text-[12.5px] text-rose-400 font-mono">{error}</p>
          )}
        </div>
        <button
          type="button"
          onClick={onClick}
          disabled={submitting}
          className={
            'shrink-0 px-3.5 py-2 rounded-md text-[13px] font-medium border hairline transition-colors ' +
            (confirming
              ? 'bg-rose-500/15 text-rose-300 border-rose-500/40 hover:bg-rose-500/25'
              : 'text-zinc-300 hover:text-zinc-100 hover:bg-white/[.04]') +
            (submitting ? ' opacity-60 cursor-wait' : '')
          }
        >
          {submitting
            ? t('account.signout_all.submitting')
            : confirming
              ? t('account.signout_all.confirm')
              : t('account.signout_all.cta')}
        </button>
      </div>
    </Card>
  );
}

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

type SettingsTab = 'general' | 'account' | 'preferences' | 'alerts' | 'api';

function SettingsScreen({
  prefs,
  setPref,
  resetPrefs,
}: {
  prefs: UserPreferences;
  setPref: <K extends keyof UserPreferences>(k: K, v: UserPreferences[K]) => void;
  resetPrefs: () => void;
}) {
  const { t } = useTranslation('settings');
  // Tab persistida no hash (#general, #account, ...) pra recarregar
  // mantendo o contexto e pra deep-link funcionar (ex.: link "ver chaves"
  // num email → /settings#api).
  const [tab, setTab] = useState<SettingsTab>(() => {
    if (typeof location === 'undefined') return 'general';
    const h = location.hash.replace(/^#/, '');
    return (['general', 'account', 'preferences', 'alerts', 'api'] as SettingsTab[]).includes(h as SettingsTab)
      ? (h as SettingsTab)
      : 'general';
  });

  useEffect(() => {
    if (typeof history === 'undefined') return;
    if (location.hash.replace(/^#/, '') !== tab) {
      history.replaceState(null, '', `${location.pathname}${location.search}#${tab}`);
    }
  }, [tab]);

  const tabs = [
    { id: 'general', label: t('tabs.general') },
    { id: 'account', label: t('tabs.account') },
    { id: 'preferences', label: t('tabs.preferences') },
    { id: 'alerts', label: t('tabs.alerts') },
    { id: 'api', label: t('tabs.api') },
  ];

  return (
    <div className="p-5 max-w-3xl mx-auto w-full space-y-4">
      <div>
        <h1 className="text-[22px] font-medium tracking-tight">{t('title')}</h1>
        <p className="text-[13px] text-zinc-500 mt-0.5">{t('subtitle')}</p>
      </div>

      <Tabs tabs={tabs} value={tab} onChange={(id) => setTab(id as SettingsTab)} />

      {tab === 'general' && (
        <div className="space-y-4">
          <LanguagePrefsCard />
          {/* Apenas dark/light fica no nível do usuário — questão de acessibilidade.
              Cor de destaque + fonte vivem em Admin → Aparência (são branding global). */}
          <Card className="p-5 space-y-3">
            <div className="text-[11px] uppercase tracking-wider text-zinc-500">{t('theme.title')}</div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPref('dark', true)}
                className={`flex-1 h-10 rounded-md border text-[13px] inline-flex items-center justify-center gap-2 transition-colors ${
                  prefs.dark
                    ? 'border-[color:var(--accent)]/50 bg-[color:var(--accent-soft)] text-zinc-100'
                    : 'hairline text-zinc-400 hover:bg-white/[.04]'
                }`}
              >
                <I.Moon size={14} /> {t('theme.dark')}
              </button>
              <button
                type="button"
                onClick={() => setPref('dark', false)}
                className={`flex-1 h-10 rounded-md border text-[13px] inline-flex items-center justify-center gap-2 transition-colors ${
                  !prefs.dark
                    ? 'border-[color:var(--accent)]/50 bg-[color:var(--accent-soft)] text-zinc-100'
                    : 'hairline text-zinc-400 hover:bg-white/[.04]'
                }`}
              >
                <I.Sun size={14} /> {t('theme.light')}
              </button>
            </div>
            <div className="pt-2 flex justify-between items-center border-t hairline">
              <span
                className="text-[11.5px] text-zinc-500"
                dangerouslySetInnerHTML={{ __html: t('theme.hint_admin_html') }}
              />
              <Btn variant="ghost" size="sm" onClick={resetPrefs}>
                <I.Refresh size={12} /> {t('theme.reset')}
              </Btn>
            </div>
          </Card>
        </div>
      )}

      {tab === 'account' && (
        <div className="space-y-4">
          <ChangePasswordCard />
          <SignOutEverywhereCard />
        </div>
      )}

      {tab === 'preferences' && (
        <div className="space-y-4">
          <ActivityViewPrefsCard prefs={prefs} setPref={setPref} />
          <BrowserNotificationsCard prefs={prefs} setPref={setPref} />
          <VulnNotifyPrefsCard prefs={prefs} setPref={setPref} />
        </div>
      )}

      {tab === 'alerts' && <AlertRulesScreen />}

      {tab === 'api' && (
        <div className="space-y-4">
          <ApiKeysCard />
        </div>
      )}
    </div>
  );
}

/**
 * Card de API keys — gerencia chaves usadas por integrações de terceiros
 * que consomem /api/v1. A key em claro só aparece UMA vez (no momento da
 * criação) com um aviso de "copie agora"; depois disso só o prefixo
 * (sk_xxxx…) fica visível pra identificar.
 */
function ApiKeysCard() {
  const { t } = useTranslation('settings');
  const [keys, setKeys] = useState<ApiKeyDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<'user' | 'admin'>('user');
  const [newExpiresInDays, setNewExpiresInDays] = useState<string>('');
  const [revealedKey, setRevealedKey] = useState<{ key: string; prefix: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const reload = async () => {
    try {
      const rows = await api.listApiKeys();
      setKeys(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void reload();
  }, []);

  const create = async () => {
    const name = newName.trim();
    if (!name || creating) return;
    setCreating(true);
    setError(null);
    try {
      const expires = newExpiresInDays.trim() ? Number(newExpiresInDays) : undefined;
      const out = await api.createApiKey({
        name,
        role: newRole,
        ...(expires && Number.isFinite(expires) ? { expiresInDays: expires } : {}),
      });
      setRevealedKey({ key: out.key, prefix: out.prefix });
      setNewName('');
      setNewRole('user');
      setNewExpiresInDays('');
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  const revoke = async (id: string, name: string) => {
    if (!window.confirm(t('apikeys.confirm_revoke', { name }))) return;
    try {
      await api.revokeApiKey(id);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const copyKey = async () => {
    if (!revealedKey) return;
    try {
      await navigator.clipboard.writeText(revealedKey.key);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard pode falhar em contextos não-HTTPS — usuário copia manual
    }
  };

  const activeKeys = (keys ?? []).filter((k) => !k.revokedAt);
  const revokedKeys = (keys ?? []).filter((k) => k.revokedAt);

  return (
    <Card className="p-5 space-y-4">
      <div>
        <div className="text-[11px] uppercase tracking-wider text-zinc-500">
          {t('apikeys.title')}
        </div>
        <p className="text-[12.5px] text-zinc-500 mt-1">
          {t('apikeys.subtitle')}{' '}
          <a
            href="/api/v1/docs"
            target="_blank"
            rel="noreferrer"
            className="text-[color:var(--accent)] hover:underline"
          >
            {t('apikeys.docs_link')} →
          </a>
        </p>
      </div>

      {error && (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono break-all">
          {error}
        </div>
      )}

      {/* Banner com a key recém-criada — só aparece UMA vez. Usuário tem que
          copiar agora, depois não tem como recuperar. */}
      {revealedKey && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
          <div className="flex items-center gap-2 text-[12px] text-amber-200">
            <strong>{t('apikeys.copy_now_title')}</strong>
          </div>
          <p className="text-[12px] text-amber-100/80">{t('apikeys.copy_now_hint')}</p>
          <div className="flex gap-2 items-stretch">
            <code className="flex-1 rounded border hairline bg-[#070709] px-2 py-1.5 text-[12px] font-mono text-zinc-100 break-all">
              {revealedKey.key}
            </code>
            <Btn variant="primary" size="sm" onClick={() => void copyKey()}>
              {copied ? t('apikeys.copied') : t('apikeys.copy')}
            </Btn>
          </div>
          <button
            type="button"
            onClick={() => setRevealedKey(null)}
            className="text-[11px] text-amber-200/70 hover:text-amber-100 underline"
          >
            {t('apikeys.dismiss')}
          </button>
        </div>
      )}

      {/* Form de criação — sem container interno (que ficava cinza horroroso
          no light mode). Os fields herdam o fundo do Card, separados do resto
          do conteúdo por um border-top sutil. */}
      <div className="pt-3 border-t hairline space-y-2">
        <div className="text-[11px] uppercase tracking-wider text-zinc-500">
          {t('apikeys.create_title')}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-[1fr,140px,120px,auto] gap-2 items-end">
          <div>
            <label className="text-[11px] text-zinc-500 block mb-1">
              {t('apikeys.field_name')}
            </label>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={t('apikeys.placeholder_name')}
              maxLength={80}
              className="w-full rounded-md border hairline bg-white/[.02] px-2.5 py-1.5 text-[13px] ring-accent"
            />
          </div>
          <div>
            <label className="text-[11px] text-zinc-500 block mb-1">
              {t('apikeys.field_role')}
            </label>
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as 'user' | 'admin')}
              className="w-full rounded-md border hairline bg-white/[.02] px-2.5 py-1.5 text-[13px] ring-accent"
            >
              <option value="user">{t('apikeys.role_user')}</option>
              <option value="admin">{t('apikeys.role_admin')}</option>
            </select>
          </div>
          <div>
            <label className="text-[11px] text-zinc-500 block mb-1">
              {t('apikeys.field_expires')}
            </label>
            <input
              type="number"
              min={1}
              max={3650}
              value={newExpiresInDays}
              onChange={(e) => setNewExpiresInDays(e.target.value)}
              placeholder={t('apikeys.placeholder_expires')}
              className="w-full rounded-md border hairline bg-white/[.02] px-2.5 py-1.5 text-[13px] ring-accent"
            />
          </div>
          <Btn
            variant="primary"
            size="md"
            onClick={() => void create()}
            disabled={!newName.trim() || creating}
          >
            {creating ? '…' : t('apikeys.create_btn')}
          </Btn>
        </div>
      </div>

      {/* Lista */}
      {keys === null ? (
        <div className="text-[12px] text-zinc-500 font-mono">{t('apikeys.loading')}</div>
      ) : activeKeys.length === 0 && revokedKeys.length === 0 ? (
        <div className="text-[12px] text-zinc-500 font-mono italic">{t('apikeys.empty')}</div>
      ) : (
        <div className="space-y-1.5">
          {activeKeys.map((k) => (
            <ApiKeyRow key={k.id} k={k} onRevoke={() => void revoke(k.id, k.name)} />
          ))}
          {revokedKeys.length > 0 && (
            <div className="pt-2 mt-2 border-t hairline space-y-1.5">
              <div className="text-[10.5px] uppercase tracking-wider text-zinc-600">
                {t('apikeys.revoked_section')}
              </div>
              {revokedKeys.map((k) => (
                <ApiKeyRow key={k.id} k={k} onRevoke={null} />
              ))}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function ApiKeyRow({
  k,
  onRevoke,
}: {
  k: ApiKeyDTO;
  onRevoke: (() => void) | null;
}) {
  const { t } = useTranslation('settings');
  const expired = k.expiresAt && new Date(k.expiresAt).getTime() < Date.now();
  return (
    <div
      className={`flex items-center gap-3 px-3 py-2 rounded-md border hairline bg-white/[.02] ${
        k.revokedAt ? 'opacity-50' : ''
      }`}
    >
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-[13px] text-zinc-100 truncate">{k.name}</span>
          <code className="text-[11px] font-mono text-zinc-500">{k.prefix}…</code>
          {k.role === 'admin' && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
              admin
            </span>
          )}
          {expired && !k.revokedAt && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30">
              {t('apikeys.expired_tag')}
            </span>
          )}
          {k.revokedAt && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-700/40 text-zinc-400 border border-zinc-600/40">
              {t('apikeys.revoked_tag')}
            </span>
          )}
        </div>
        <div className="text-[11px] text-zinc-500 font-mono mt-0.5">
          {t('apikeys.created_at', { date: new Date(k.createdAt).toLocaleString() })}
          {k.lastUsedAt && (
            <>
              {' · '}
              {t('apikeys.last_used', { date: new Date(k.lastUsedAt).toLocaleString() })}
            </>
          )}
          {k.expiresAt && (
            <>
              {' · '}
              {t('apikeys.expires_at', { date: new Date(k.expiresAt).toLocaleString() })}
            </>
          )}
        </div>
      </div>
      {onRevoke && (
        <Btn variant="ghost" size="sm" onClick={onRevoke}>
          {t('apikeys.revoke')}
        </Btn>
      )}
    </div>
  );
}

/**
 * Card de idioma — usa o LanguageSwitcher já pronto. O texto fica curto;
 * o switcher faz todo o trabalho (persistir, mudar URL, sync server).
 */
function LanguagePrefsCard() {
  const { t } = useTranslation('settings');
  return (
    <Card className="p-5 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">{t('language.title')}</div>
          <p className="text-[12px] text-zinc-500 mt-1 leading-relaxed max-w-md">
            {t('language.description')}
          </p>
        </div>
        <LanguageSwitcher />
      </div>
    </Card>
  );
}

/**
 * Preferência de notificação de vulnerabilidades. Usuário marca quais
 * severidades quer receber por email. Recomendado: só `critical` — evita
 * avalanche. KEV já entra como `critical` via override no matcher.
 */
function VulnNotifyPrefsCard({
  prefs,
  setPref,
}: {
  prefs: UserPreferences;
  setPref: <K extends keyof UserPreferences>(k: K, v: UserPreferences[K]) => void;
}) {
  const { t } = useTranslation('settings');
  const ALL: Array<{ key: 'critical' | 'high' | 'medium' | 'low'; label: string; hint: string; tone: string }> = [
    { key: 'critical', label: t('vuln_notify.severities.critical_label'), hint: t('vuln_notify.severities.critical_hint'), tone: 'text-rose-300' },
    { key: 'high', label: t('vuln_notify.severities.high_label'), hint: t('vuln_notify.severities.high_hint'), tone: 'text-orange-300' },
    { key: 'medium', label: t('vuln_notify.severities.medium_label'), hint: t('vuln_notify.severities.medium_hint'), tone: 'text-amber-300' },
    { key: 'low', label: t('vuln_notify.severities.low_label'), hint: t('vuln_notify.severities.low_hint'), tone: 'text-zinc-300' },
  ];
  const selected = new Set<string>(prefs.vulnNotifySeverities ?? ['critical']);
  // Flash "salvo ✓" por ~1.5s após cada toggle. Auto-save é silencioso por
  // design (já roda na atualização do tema/fonte/etc.) mas aqui a mudança
  // afeta volume de email — usuário precisa ver confirmação.
  const [savedFlash, setSavedFlash] = useState(false);
  const flashTimer = useRef<number | null>(null);
  const toggle = (k: 'critical' | 'high' | 'medium' | 'low') => {
    const next = new Set(selected);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    setPref('vulnNotifySeverities', Array.from(next) as ('critical' | 'high' | 'medium' | 'low')[]);
    setSavedFlash(true);
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setSavedFlash(false), 1500);
  };
  useEffect(() => {
    return () => {
      if (flashTimer.current) window.clearTimeout(flashTimer.current);
    };
  }, []);
  return (
    <Card className="p-5 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">{t('vuln_notify.title')}</div>
          <p
            className="text-[12px] text-zinc-500 mt-1 leading-relaxed"
            dangerouslySetInnerHTML={{ __html: t('vuln_notify.description_html') }}
          />
        </div>
        <span
          className={`text-[11px] font-mono shrink-0 transition-opacity duration-200 ${
            savedFlash ? 'text-emerald-300 opacity-100' : 'opacity-0'
          }`}
          aria-live="polite"
        >
          {t('vuln_notify.saved_flash')}
        </span>
      </div>
      <div className="space-y-2">
        {ALL.map(({ key, label, hint, tone }) => (
          <label
            key={key}
            className="flex items-center gap-3 px-3 py-2 rounded-md hairline hover:bg-white/[.025] cursor-pointer"
          >
            <input
              type="checkbox"
              checked={selected.has(key)}
              onChange={() => toggle(key)}
              className="accent-[color:var(--accent)]"
            />
            <span className={`text-[13px] font-medium ${tone}`}>{label}</span>
            <span className="text-[11.5px] text-zinc-500 font-mono">· {hint}</span>
          </label>
        ))}
      </div>
      <div className="pt-2 border-t hairline text-[11px] text-zinc-500 font-mono">
        {t('vuln_notify.footer')} {selected.size === 0 && (
          <span className="text-amber-300">{t('vuln_notify.none_warning')}</span>
        )}
      </div>
    </Card>
  );
}

/**
 * Override por-usuário do feed "Atividade recente". Os valores aqui são
 * só pra visualização — não afetam o que está no banco. São clampados
 * pelo teto que o admin definiu em "Sistema".
 */

/**
 * Card de notificações nativas do browser pra alertas.
 *
 * Estados de UX (3 cenários):
 *   1. Browser não suporta (SSR ou Safari muito antigo) — esconde card
 *   2. permission='default' → mostra botão "Permitir notificações"
 *      (requestPermission só funciona em user gesture; por isso o
 *      botão dispara em onClick)
 *   3. permission='granted' → mostra toggle (liga/desliga a preference)
 *   4. permission='denied' → mostra instrução pra reabilitar no browser
 *      (não conseguimos abrir o prompt de novo via API; depende do user
 *      ir em chrome://settings/content/notifications)
 */
function BrowserNotificationsCard({
  prefs,
  setPref,
}: {
  prefs: UserPreferences;
  setPref: <K extends keyof UserPreferences>(k: K, v: UserPreferences[K]) => void;
}) {
  const { t } = useTranslation('settings');
  const supported = typeof window !== 'undefined' && 'Notification' in window;
  const [permission, setPermission] = useState<NotificationPermission>(() =>
    supported ? Notification.permission : 'denied',
  );
  // Resync periódico caso o user mude direto no browser.
  useEffect(() => {
    if (!supported) return;
    const id = setInterval(() => {
      if (Notification.permission !== permission) setPermission(Notification.permission);
    }, 5000);
    return () => clearInterval(id);
  }, [permission, supported]);

  const enabled = prefs.notificationsBrowserEnabled === true;

  const handleRequest = async () => {
    if (!supported) return;
    try {
      const p = await Notification.requestPermission();
      setPermission(p);
      if (p === 'granted') {
        setPref('notificationsBrowserEnabled', true);
        // Pequeno toast de confirmação via própria API.
        new Notification(t('browserNotif.welcome_title'), {
          body: t('browserNotif.welcome_body'),
          icon: '/favicon.svg',
          tag: 'scenter:welcome',
        });
        // Resumo dos alertas já abertos. Alertas antigos não re-disparam
        // notification por design (não inundar a cada page refresh), mas
        // queremos avisar UMA VEZ no momento que o user habilita pela
        // primeira vez — senão ele liga, vê "ok" e some um alerta crítico
        // de 6 dias atrás que ele nem sabia que tinha.
        try {
          const alerts = await api.listAlerts(false);
          const crit = alerts.filter((a) => a.severity === 'critical' && !a.resolvedAt);
          const warn = alerts.filter((a) => a.severity === 'warning' && !a.resolvedAt);
          if (crit.length + warn.length > 0) {
            const body = [
              crit.length > 0 ? t('browserNotif.summary_crit', { count: crit.length }) : '',
              warn.length > 0 ? t('browserNotif.summary_warn', { count: warn.length }) : '',
            ]
              .filter(Boolean)
              .join(' · ');
            const n = new Notification(t('browserNotif.summary_title'), {
              body,
              icon: '/favicon.svg',
              tag: 'scenter:welcome-summary',
              requireInteraction: crit.length > 0,
            });
            n.onclick = () => {
              window.focus();
              window.history.pushState({}, '', '/');
              window.dispatchEvent(new PopStateEvent('popstate'));
              n.close();
            };
          }
        } catch {
          // listAlerts não-essencial; falha silenciosa
        }
      }
    } catch {
      // ignore
    }
  };

  if (!supported) return null;

  return (
    <Card className="p-4">
      <div className="flex items-baseline justify-between mb-1">
        <h3 className="text-[13px] font-medium text-zinc-100">
          {t('browserNotif.title')}
        </h3>
        <span className="text-[10.5px] font-mono uppercase tracking-wider text-zinc-500">
          {permission === 'granted'
            ? t('browserNotif.status_granted')
            : permission === 'denied'
              ? t('browserNotif.status_denied')
              : t('browserNotif.status_default')}
        </span>
      </div>
      <p className="text-[12px] text-zinc-500 mb-3 leading-snug">
        {t('browserNotif.description')}
      </p>

      {permission === 'default' && (
        <Btn variant="primary" size="md" onClick={() => void handleRequest()}>
          {t('browserNotif.request_button')}
        </Btn>
      )}

      {permission === 'granted' && (
        <label className="flex items-center gap-3 cursor-pointer">
          <button
            type="button"
            onClick={() => setPref('notificationsBrowserEnabled', !enabled)}
            className={`shrink-0 relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
              enabled ? 'bg-emerald-500/70' : 'bg-zinc-700/50'
            }`}
            aria-label={enabled ? t('browserNotif.toggle_off') : t('browserNotif.toggle_on')}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                enabled ? 'translate-x-5' : 'translate-x-1'
              }`}
            />
          </button>
          <span className="text-[12.5px] text-zinc-300">
            {enabled ? t('browserNotif.toggle_on_label') : t('browserNotif.toggle_off_label')}
          </span>
        </label>
      )}

      {permission === 'denied' && (
        <p className="text-[12px] text-amber-300 leading-snug">
          {t('browserNotif.denied_hint')}
        </p>
      )}
    </Card>
  );
}

function ActivityViewPrefsCard({
  prefs,
  setPref,
}: {
  prefs: UserPreferences;
  setPref: <K extends keyof UserPreferences>(k: K, v: UserPreferences[K]) => void;
}) {
  const { t } = useTranslation('settings');
  const [sysMax, setSysMax] = useState<SystemSettingsDTO | null>(null);
  useEffect(() => {
    // Lê o teto. Se o usuário não for admin, /admin/system dá 403 — nesse
    // caso usamos defaults conservadores só pra mostrar o input (não há
    // como saber o teto real sem expor um endpoint público).
    void api.getSystemSettings().then(setSysMax).catch(() => setSysMax(null));
  }, []);

  // Quando o user não personaliza, mostra o default do sistema com placeholder.
  const placeholderCount = sysMax?.activityRetentionMaxRows ?? 5000;
  const placeholderDays = sysMax?.activityRetentionDays ?? 90;

  return (
    <Card className="p-5 space-y-4">
      <div>
        <h2 className="text-[15px] font-medium">{t('activity_view.title')}</h2>
        <p className="text-[12.5px] text-zinc-500 mt-1 leading-relaxed">
          {t('activity_view.description_prefix')}
          {sysMax && (
            <span
              className="text-zinc-400 font-mono"
              // i18next interpola valores numa string só — sem JSX inline,
              // o que mantém o JSON simples e traduzível.
            >
              {t('activity_view.system_default', {
                events: sysMax.activityRetentionMaxRows,
                days: sysMax.activityRetentionDays,
              })}
            </span>
          )}
          .
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
            {t('activity_view.show_up_to')}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={1}
              max={sysMax?.activityRetentionMaxRows ?? 1_000_000}
              value={prefs.activityViewMaxCount ?? ''}
              onChange={(e) => {
                const v = e.target.value;
                setPref(
                  'activityViewMaxCount',
                  v === '' ? undefined : Math.max(1, Number.parseInt(v, 10) || 1),
                );
              }}
              placeholder={String(placeholderCount)}
              className="w-28 h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 placeholder:text-zinc-600 ring-accent tabnum"
            />
            <span className="text-[12.5px] text-zinc-400">{t('activity_view.events')}</span>
          </div>
        </div>
        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
            {t('activity_view.last_n')}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={1}
              max={sysMax?.activityRetentionDays ?? 3650}
              value={prefs.activityViewMaxDays ?? ''}
              onChange={(e) => {
                const v = e.target.value;
                setPref(
                  'activityViewMaxDays',
                  v === '' ? undefined : Math.max(1, Number.parseInt(v, 10) || 1),
                );
              }}
              placeholder={String(placeholderDays)}
              className="w-24 h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 placeholder:text-zinc-600 ring-accent tabnum"
            />
            <span className="text-[12.5px] text-zinc-400">{t('activity_view.days')}</span>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between pt-3 border-t hairline">
        <span className="text-[11px] text-zinc-500 font-mono">{t('activity_view.clamped_hint')}</span>
        <ClearActivitiesButton />
      </div>
    </Card>
  );
}

/**
 * Botão "limpar feed" — apaga TODAS as atividades do workspace do
 * usuário corrente. Operação destrutiva, exige confirmação. Backend
 * faz `DELETE /api/activities` (sem filtros = limpa tudo do tenant).
 */
function ClearActivitiesButton() {
  const { t } = useTranslation('settings');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const handle = async () => {
    if (!confirm(t('clear_activities.confirm'))) return;
    setBusy(true);
    setResult(null);
    try {
      const r = await api.clearActivities();
      setResult(t('clear_activities.result', { count: r.removed }));
      setTimeout(() => setResult(null), 4000);
    } catch (err) {
      setResult(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex items-center gap-3">
      {result && <span className="text-[11.5px] font-mono text-zinc-400">{result}</span>}
      <Btn variant="danger" size="sm" onClick={() => void handle()} disabled={busy}>
        <I.X size={11} /> {busy ? t('clear_activities.busy') : t('clear_activities.label')}
      </Btn>
    </div>
  );
}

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
