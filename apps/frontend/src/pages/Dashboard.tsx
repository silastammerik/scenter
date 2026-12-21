import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { I } from '@/components/icons';
// PanelLogo é usado só dentro de ServerDetail agora.
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { NotificationsBell } from '@/components/NotificationsBell';
import { CommandPalette } from '@/components/CommandPalette';
import {
  HexMark,
  Kbd,
  ThemeToggle,
  Wordmark,
  type Theme,
} from '@/components/ui';
import { useAlerts, useFindingsSummary, useServers } from '@/hooks/useServers';
import { MONITORING_RULE_IDS } from '@repo/types';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import type { ServerDTO, UserPreferences } from '@repo/types';
import { useRouter, type Route } from '@/lib/router';
import { BillingScreen } from '@/components/BillingScreen';
import { InvoicesScreen } from '@/components/InvoicesScreen';
import { AdminFinanceScreen } from '@/components/AdminFinanceScreen';
import { AdminOverviewScreen } from '@/features/admin/AdminOverviewScreen';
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
import { CveAutoApplyScreen } from '@/features/settings/CveAutoApplyScreen';
import { HelpScreen } from '@/features/help/HelpScreen';
import { TicketsScreen } from '@/features/help/tickets/TicketsScreen';
import { TicketDetailScreen } from '@/features/help/tickets/TicketDetailScreen';
import { AdminTicketsScreen } from '@/features/admin/AdminTicketsScreen';
import { RoadmapScreen } from '@/features/roadmap/RoadmapScreen';
import { WhatsNewScreen } from '@/features/changelog/WhatsNewScreen';
import {
  AISettingsScreen,
  BrandSettingsScreen,
  GoogleOAuthSettingsScreen,
  ObjectStorageSettingsScreen,
  ProxySettingsScreen,
  SmtpSettingsScreen,
  SystemSettingsScreen,
} from '@/features/admin/AdminSettingsScreens';
import { LandingContentScreen } from '@/features/admin/LandingContentScreen';
import { useBrowserAlertNotifications } from '@/hooks/useBrowserAlertNotifications';
import { useInactivityLogout } from '@/hooks/useInactivityLogout';
import { useToast } from '@/components/Toast';
// TerminalModal, SECURITY_STATUS_STYLES, securityFixes helpers viraram dep
// das tabs extraídas (Security/Updates) — removidos do scope do Dashboard.
import { CveSettingsScreen } from '@/components/CveSettingsScreen';
import { VulnerabilitiesScreen } from '@/components/VulnerabilitiesScreen';
import { useEntitlements } from '@/lib/EntitlementsContext';
import { PlanRibbon } from '@/components/FeatureGate';
import { IS_SELF_HOSTED } from '@/lib/selfHosted';

/**
 * Seções comerciais do SaaS — removidas da sidebar no build self-hosted
 * (sem paywall: o backend libera tudo e não existe tela de cobrança).
 */
const SELF_HOSTED_HIDDEN_SECTIONS: ReadonlySet<string> = new Set([
  'billing',
  'invoices',
  'admin-plans',
  'admin-billing',
  'admin-finance',
]);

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
  | 'tickets'
  | 'ticket-detail'
  | 'admin-tickets'
  | 'settings'
  | 'cve-policy'
  | 'billing'
  | 'invoices'
  | 'changelog'
  | 'roadmap'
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
  | 'admin-finance'
  | 'admin-google-oauth'
  | 'admin-landing'
  | 'admin-overview'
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
  changelogUnseen,
  roadmapPendingCount,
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
  /** Há versão nova de Novidades ainda não vista (badge na sidebar). */
  changelogUnseen: boolean;
  /** Sugestões de roadmap aguardando moderação (badge só pra admin). */
  roadmapPendingCount: number;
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
  const allItems: SidebarItem[] = [
    { id: 'home', label: t('nav.home'), icon: <I.Dashboard size={15} /> },
    { id: 'servers', label: t('nav.servers'), icon: <I.Server size={15} />, count: serversCount },
    { id: 'backups', label: t('nav.backups'), icon: <I.CloudUp size={15} />, badge: 'ok', feature: 'backups.read', hideWhenLocked: true },
    { id: 'vulnerabilities', label: t('nav.vulnerabilities'), icon: <I.Shield size={15} />, count: vulnsCount, feature: 'security.read' },
    { id: 'security', label: t('nav.security'), icon: <I.Lock size={15} />, count: hardeningCount, feature: 'security.read' },
    { id: 'monitoring', label: t('nav.monitoring'), icon: <I.Activity size={15} />, feature: 'monitoring.probes' },
    { id: 'alerts', label: t('nav.alerts'), icon: <I.Bell size={15} />, count: monitoringAlertsCount, feature: 'alerts.read' },
    { id: 'settings', label: t('nav.settings'), icon: <I.Settings size={15} /> },
    { id: 'billing', label: t('nav.billing'), icon: <I.CreditCard size={15} /> },
    { id: 'invoices', label: t('nav.invoices', { defaultValue: 'Faturas' }), icon: <I.Tag size={15} /> },
    {
      id: 'changelog',
      label: t('nav.changelog'),
      icon: <I.Zap size={15} />,
      badge: changelogUnseen ? 'warn' : undefined,
    },
    { id: 'help', label: t('nav.help'), icon: <I.Sparkles size={15} /> },
    { id: 'roadmap', label: t('nav.roadmap'), icon: <I.Map size={15} />, count: roadmapPendingCount || undefined },
    // ── Administration (admin-only) ───────────────────────────────
    { id: 'home', label: t('nav.admin'), icon: <I.Shield size={15} />, header: true, roles: ['admin'] },
    { id: 'admin-overview', label: t('nav.admin_overview'), icon: <I.Dashboard size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-users', label: t('nav.admin_users'), icon: <I.Users size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-tickets', label: t('nav.admin_tickets', { defaultValue: 'Suporte' }), icon: <I.Bell size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-plans', label: t('nav.admin_plans'), icon: <I.CreditCard size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-billing', label: t('nav.admin_billing'), icon: <I.CreditCard size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-finance', label: t('nav.admin_finance', { defaultValue: 'Financeiro' }), icon: <I.Activity size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-ai', label: t('nav.admin_ai'), icon: <I.Sparkles size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-brand', label: t('nav.admin_brand'), icon: <I.Sun size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-landing', label: t('nav.admin_landing', { defaultValue: 'Landing' }), icon: <I.Layers size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-smtp', label: t('nav.admin_smtp'), icon: <I.Bell size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-google-oauth', label: t('nav.admin_google_oauth', { defaultValue: 'Login Google' }), icon: <I.Lock size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-proxy', label: t('nav.admin_proxy'), icon: <I.External size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-object-storage', label: t('nav.admin_object_storage'), icon: <I.Database size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-email-logs', label: t('nav.admin_email_logs'), icon: <I.Bell size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-cve', label: t('nav.admin_cve'), icon: <I.Shield size={15} />, indent: 1, roles: ['admin'] },
    { id: 'admin-system', label: t('nav.admin_system'), icon: <I.Settings size={15} />, indent: 1, roles: ['admin'] },
  ];
  // Self-hosted: remove as seções comerciais (sem paywall nesse build).
  const items = IS_SELF_HOSTED
    ? allItems.filter((it) => !SELF_HOSTED_HIDDEN_SECTIONS.has(it.id))
    : allItems;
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
              <HexMark size={28} />
            </button>
            <div className="flex md:hidden items-center gap-2 flex-1">
              <button type="button" onClick={onLanding} className="flex items-center gap-2 hover:opacity-80">
                <Wordmark size="md" />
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
              <Wordmark size="md" />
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
            // Self-hosted não tem tela de billing — card é informativo.
            onClick={IS_SELF_HOSTED ? undefined : () => setSection('billing')}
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
  onOpenSearch,
}: {
  theme: Theme;
  setTheme: (t: Theme) => void;
  onLanding: () => void;
  liveConnected: boolean;
  /** Abre o drawer da sidebar no mobile — botão hamburger só aparece < md. */
  onMobileMenuOpen: () => void;
  /** Abre o command palette (busca global). */
  onOpenSearch: () => void;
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
        <Wordmark size="md" />
      </button>
      {/* Search bar — full em desktop, só ícone em mobile pra economizar espaço. */}
      <div className="ml-2 flex-1 max-w-[520px] hidden sm:block">
        <button
          type="button"
          onClick={onOpenSearch}
          className="w-full h-8 flex items-center gap-2 px-2.5 rounded-md border hairline bg-white/[.02] text-[13px] text-zinc-400 hover:text-zinc-200 hover:bg-white/[.04] transition-colors"
        >
          <I.Search size={13} />
          <span className="flex-1 truncate text-left">{t('topbar.search_placeholder')}</span>
          <Kbd>⌘</Kbd>
          <Kbd>K</Kbd>
        </button>
      </div>
      {/* Botão de busca compacto no mobile (a barra full fica oculta < sm). */}
      <button
        type="button"
        onClick={onOpenSearch}
        className="sm:hidden ml-1 h-8 w-8 grid place-items-center rounded-md border hairline bg-white/[.02] text-zinc-400 hover:text-zinc-200"
        aria-label={t('topbar.search_placeholder')}
      >
        <I.Search size={15} />
      </button>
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


// Admin settings screens (System/Brand/SMTP/GoogleOAuth/Proxy/ObjectStorage/AI)
// extraídos pra features/admin/AdminSettingsScreens.tsx (slice #15).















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
  // aberta esquecida = acesso total à frota. Inatividade → logout + toast.
  // Configurável por usuário (prefs.sessionIdleTimeoutMin); default 30min.
  // Segunda camada do TTL do JWT (refresh de 7d é o teto duro).
  const { logout: doLogout, user: authUser } = useAuth();
  const inactivityToast = useToast();
  useInactivityLogout({
    timeoutMinutes: prefs.sessionIdleTimeoutMin ?? 30,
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
  const [paletteOpen, setPaletteOpen] = useState(false);
  // ⌘K / Ctrl+K abre a busca global (command palette). Também `/` quando o
  // foco não está num input.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Política de auto-update de CVEs: busca o estado pra exibir o banner
  // (dispensável) quando ainda não foi configurada. SEM redirect forçado —
  // pós-login cai na home; configurar é opcional. O banner só aparece pra
  // quem tem `security.read` (Pro+); Free não lida com CVEs.
  const [cveConfigured, setCveConfigured] = useState<boolean | null>(null);
  const [cveBannerDismissed, setCveBannerDismissed] = useState(false);
  // `has` pra gatear o banner de CVE por feature (security.read = Pro+).
  const { has } = useEntitlements();
  useEffect(() => {
    let cancelled = false;
    void api
      .getCveAutoApply()
      .then((p) => {
        if (cancelled) return;
        setCveConfigured(p.configured);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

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
    section === 'detail' || section === 'add'
      ? 'servers'
      : // Tickets vivem dentro da Ajuda — destacam "Ajuda" na sidebar.
        section === 'tickets' || section === 'ticket-detail'
        ? 'help'
        : section;

  // Versão mais recente do changelog (pro badge "novidade não vista").
  const [changelogLatest, setChangelogLatest] = useState<string | null>(null);
  useEffect(() => {
    void api
      .getChangelog()
      .then((r) => setChangelogLatest(r.latest))
      .catch(() => undefined);
  }, []);
  const changelogUnseen =
    changelogLatest != null && changelogLatest !== prefs.changelogLastSeenVersion;

  // Sugestões de roadmap aguardando moderação — badge na sidebar só pro admin.
  // O endpoint é admin-gated; pra não-admin nem chamamos (count fica 0).
  const [roadmapPendingCount, setRoadmapPendingCount] = useState(0);
  useEffect(() => {
    if (authUser?.role !== 'admin') {
      setRoadmapPendingCount(0);
      return;
    }
    void api
      .listRoadmapPending()
      .then((rows) => setRoadmapPendingCount(rows.length))
      .catch(() => undefined);
  }, [authUser?.role]);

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
        changelogUnseen={changelogUnseen}
        roadmapPendingCount={roadmapPendingCount}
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
          onOpenSearch={() => setPaletteOpen(true)}
        />
        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          onNavigate={(r) => navigate(r)}
        />
        <PlanRibbon />
        <main className="flex-1 min-h-0 overflow-auto nice-scroll">
          {cveConfigured === false && !cveBannerDismissed && section !== 'cve-policy' && has('security.read') && (
            <div className="m-5 mb-0 rounded-lg border border-[color:var(--accent)]/30 bg-[color:var(--accent-soft)] px-4 py-3 flex items-center gap-3 flex-wrap">
              <I.Shield size={18} className="text-[color:var(--accent)] shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="text-[13.5px] text-zinc-100 font-medium">
                  {tDashboard('cve_policy.banner_title')}
                </div>
                <div className="text-[12px] text-zinc-400 mt-0.5">
                  {tDashboard('cve_policy.banner_body')}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setCveBannerDismissed(true)}
                  className="text-[12px] text-zinc-500 hover:text-zinc-300 px-2 py-1"
                >
                  {tDashboard('cve_policy.banner_dismiss')}
                </button>
                <button
                  type="button"
                  onClick={() => navigate({ section: 'cve-policy' })}
                  className="text-[12.5px] font-medium px-3 py-1.5 rounded-md text-zinc-950"
                  style={{ background: 'var(--accent)' }}
                >
                  {tDashboard('cve_policy.banner_cta')}
                </button>
              </div>
            </div>
          )}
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
          {section === 'tickets' && <TicketsScreen />}
          {route.section === 'ticket-detail' && (
            <TicketDetailScreen ticketId={route.ticketId} />
          )}
          {section === 'admin-tickets' && <AdminTicketsScreen />}
          {section === 'roadmap' && <RoadmapScreen />}
          {section === 'settings' && (
            <SettingsScreen prefs={prefs} setPref={setPref} resetPrefs={resetPrefs} />
          )}
          {section === 'cve-policy' && (
            <CveAutoApplyScreen
              onboarding={cveConfigured === false}
              onSaved={(p) => {
                setCveConfigured(p.configured);
                navigate({ section: 'home' });
              }}
            />
          )}
          {/* Self-hosted: telas comerciais desligadas no build (backend
              libera tudo; ver SELF_HOSTED_HIDDEN_SECTIONS). */}
          {section === 'billing' && !IS_SELF_HOSTED && <BillingScreen />}
          {section === 'invoices' && !IS_SELF_HOSTED && <InvoicesScreen />}
          {section === 'changelog' && (
            <WhatsNewScreen
              lastSeenVersion={prefs.changelogLastSeenVersion}
              onSeen={(v) => setPref('changelogLastSeenVersion', v)}
            />
          )}
          {section === 'admin-ai' && <AISettingsScreen />}
          {section === 'admin-system' && <SystemSettingsScreen />}
          {section === 'admin-brand' && <BrandSettingsScreen />}
          {section === 'admin-landing' && <LandingContentScreen />}
          {section === 'admin-smtp' && <SmtpSettingsScreen />}
          {section === 'admin-google-oauth' && <GoogleOAuthSettingsScreen />}
          {section === 'admin-proxy' && <ProxySettingsScreen />}
          {section === 'admin-object-storage' && <ObjectStorageSettingsScreen />}
          {section === 'admin-email-logs' && <EmailLogsScreen />}
          {section === 'admin-cve' && <CveSettingsScreen />}
          {section === 'admin-overview' && <AdminOverviewScreen />}
          {section === 'admin-users' && <AdminUsersScreen />}
          {section === 'admin-plans' && !IS_SELF_HOSTED && <AdminPlansScreen />}
          {section === 'admin-billing' && !IS_SELF_HOSTED && <AdminBillingSettingsScreen />}
          {section === 'admin-finance' && !IS_SELF_HOSTED && <AdminFinanceScreen />}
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
        <AppFooter onVersionClick={() => navigate({ section: 'changelog' })} />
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
function AppFooter({ onVersionClick }: { onVersionClick?: () => void }) {
  const { t } = useTranslation('dashboard');
  return (
    <footer className="shrink-0 border-t hairline px-3 sm:px-5 py-2 flex items-center justify-between gap-3 text-[10.5px] font-mono text-zinc-500">
      <span className="truncate">sCenter</span>
      <button
        type="button"
        onClick={onVersionClick}
        className="tabnum hover:text-zinc-300 transition-colors"
        title={t('footer.changelog_hint')}
      >
        {t('footer.version', { version: __APP_VERSION__ })}
      </button>
    </footer>
  );
}
