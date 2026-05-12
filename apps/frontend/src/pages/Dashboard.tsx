import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { I } from '@/components/icons';
import {
  Badge,
  BarStack,
  Btn,
  Card,
  HexMark,
  Kbd,
  Sparkline,
  StatusDot,
  Tabs,
  ThemeToggle,
  Wordmark,
  type TabSpec,
  type Theme,
} from '@/components/ui';
import {
  BACKUP_HEATMAP,
  BACKUP_HISTORY,
  BACKUP_TIMELINE,
  RECENT_ACTIVITY,
  SERVERS,
} from '@/data/mock';
import { formatAge, useAlerts, useNowTick, useServers } from '@/hooks/useServers';
import { ServiceChips } from '@/components/ServiceChips';
import { countServices } from '@/lib/serviceChips';
import { dtoToDisplay } from '@/lib/displayServer';
import { agentInstallCommand, api } from '@/lib/api';
import { LineChart } from '@/components/LineChart';
import type {
  AIChatMessage,
  AlertDTO,
  AIListModelsResult,
  AIProvider,
  AISettingsDTO,
  AISettingsUpdateInput,
  AITestResult,
  PackageUpdate,
  PackageUpdatesReport,
  SecurityAuditReport,
  SecurityCheckResult,
  SecurityCheckStatus,
  HistoryMetric,
  HistoryResponse,
  HistorySeries,
} from '@repo/types';
import {
  ACCENT_PRESETS,
  FONT_PRESETS,
} from '@/lib/preferences';
import { useAuth } from '@/lib/AuthContext';
import type { Server, ServerDTO, UserPreferences } from '@repo/types';

type DashboardSection =
  | 'home'
  | 'servers'
  | 'detail'
  | 'backups'
  | 'add'
  | 'accounts'
  | 'certs'
  | 'alerts'
  | 'inv'
  | 'settings'
  | 'admin-ai';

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
}

function Sidebar({
  section,
  setSection,
  collapsed,
  setCollapsed,
  onLanding,
}: {
  section: DashboardSection;
  setSection: (s: DashboardSection) => void;
  collapsed: boolean;
  setCollapsed: (v: boolean) => void;
  onLanding: () => void;
}) {
  const { user } = useAuth();
  const items: SidebarItem[] = [
    { id: 'home', label: 'Dashboard', icon: <I.Dashboard size={15} /> },
    { id: 'servers', label: 'Servidores', icon: <I.Server size={15} />, count: 23 },
    { id: 'accounts', label: 'Contas', icon: <I.Users size={15} />, count: 1247 },
    { id: 'backups', label: 'Backups', icon: <I.CloudUp size={15} />, badge: 'ok' },
    { id: 'certs', label: 'Certificados', icon: <I.Lock size={15} />, badge: 'warn' },
    { id: 'alerts', label: 'Alertas', icon: <I.Bell size={15} />, count: 4 },
    { id: 'inv', label: 'Inventário', icon: <I.Box size={15} /> },
    { id: 'settings', label: 'Configurações', icon: <I.Settings size={15} /> },
    // ── Administration (admin-only) ───────────────────────────────
    { id: 'home', label: 'Administração', icon: <I.Shield size={15} />, header: true, roles: ['admin'] },
    { id: 'admin-ai', label: 'Inteligência Artificial', icon: <I.Sparkles size={15} />, indent: 1, roles: ['admin'] },
  ];
  const w = collapsed ? 'w-14' : 'w-[212px]';
  return (
    <aside className={`${w} shrink-0 border-r hairline flex flex-col surface-2 transition-all`}>
      <div className={`h-12 flex items-center ${collapsed ? 'justify-center' : 'px-3'} border-b hairline`}>
        {collapsed ? (
          <button type="button" onClick={onLanding} aria-label="Início">
            <HexMark size={22} />
          </button>
        ) : (
          <div className="flex items-center gap-2 flex-1">
            <button type="button" onClick={onLanding} className="flex items-center gap-2 hover:opacity-80">
              <Wordmark size="sm" />
            </button>
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              className="ml-auto w-6 h-6 grid place-items-center rounded hover:bg-white/[.05] text-zinc-500"
              aria-label="Recolher"
            >
              <I.ChevronL size={13} />
            </button>
          </div>
        )}
      </div>

      <nav className="flex-1 p-2 space-y-0.5">
        {items
          .filter((it) => !it.roles || (user?.role && it.roles.includes(user.role)))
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
            return (
              <button
                key={`${it.id}-${idx}`}
                type="button"
                onClick={() => setSection(it.id)}
                style={!collapsed ? { paddingLeft: 8 + indentPx } : undefined}
                className={`w-full h-8 flex items-center gap-2.5 px-2 rounded-md text-[13px] transition-colors ${
                  active
                    ? 'text-[color:var(--accent)] bg-[color:var(--accent-soft)]'
                    : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[.04]'
                }`}
              >
                <span className="shrink-0">{it.icon}</span>
                {!collapsed && (
                  <>
                    <span className="flex-1 text-left">{it.label}</span>
                    {it.count != null && <span className="font-mono text-[10.5px] text-zinc-500">{it.count}</span>}
                    {it.badge === 'warn' && <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />}
                    {it.badge === 'ok' && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />}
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
            aria-label="Expandir"
          >
            <I.ChevronR size={13} />
          </button>
        </div>
      )}

      {!collapsed && (
        <div className="p-3 border-t hairline">
          <div className="rounded-md border hairline p-3 bg-white/[.02]">
            <div className="flex items-center gap-2 text-[12px] mb-1">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
              <span className="text-zinc-200">Plano Pro</span>
            </div>
            <div className="text-[11px] text-zinc-500">23/25 servidores</div>
            <div className="mt-2 h-1 rounded-full bg-white/[.06] overflow-hidden">
              <div className="h-full bg-amber-400/80" style={{ width: '92%' }} />
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}

function TopBar({
  theme,
  setTheme,
  onLanding,
  liveConnected,
}: {
  theme: Theme;
  setTheme: (t: Theme) => void;
  onLanding: () => void;
  liveConnected: boolean;
}) {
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
    <header className="h-12 border-b hairline px-3 flex items-center gap-3 surface-2 relative">
      <button
        type="button"
        onClick={onLanding}
        className="text-[12px] text-zinc-500 hover:text-zinc-200 flex items-center gap-1"
      >
        <I.ChevronL size={12} /> landing
      </button>
      <div className="ml-2 flex-1 max-w-[520px]">
        <div className="h-8 flex items-center gap-2 px-2.5 rounded-md border hairline bg-white/[.02] text-[13px] text-zinc-400">
          <I.Search size={13} />
          <span className="flex-1">Buscar servidor, conta, domínio…</span>
          <Kbd>⌘</Kbd>
          <Kbd>K</Kbd>
        </div>
      </div>
      <div className="ml-auto flex items-center gap-2">
        <div
          className={`inline-flex items-center gap-1.5 px-2 h-7 rounded-md border hairline text-[11px] font-mono ${
            liveConnected ? 'text-emerald-300' : 'text-zinc-500'
          }`}
          title={liveConnected ? 'recebendo eventos em tempo real (SSE)' : 'sem stream — polling 30s'}
        >
          <span
            className={`inline-block w-1.5 h-1.5 rounded-full ${
              liveConnected ? 'bg-emerald-400 pulse-ok' : 'bg-zinc-600'
            }`}
          />
          {liveConnected ? 'ao vivo' : 'offline'}
        </div>
        <button
          type="button"
          className="relative w-8 h-8 grid place-items-center rounded-md hover:bg-white/[.05] text-zinc-400"
          aria-label="Notificações"
        >
          <I.Bell size={14} />
          <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-rose-400" />
        </button>
        <ThemeToggle theme={theme} setTheme={setTheme} />
        <div className="ml-1 pl-2 border-l hairline h-6 flex items-center">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            className="flex items-center gap-2 hover:opacity-80"
          >
            <div
              className="w-7 h-7 rounded-full grid place-items-center text-[11px] font-mono text-zinc-200"
              style={{ background: 'linear-gradient(135deg, var(--accent), var(--accent-2))' }}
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
            aria-label="Fechar menu"
          />
          <div className="absolute top-12 right-3 z-50 w-56 rounded-md border hairline surface-1 shadow-xl py-1.5">
            <div className="px-3 py-2 border-b hairline">
              <div className="text-[12px] text-zinc-200 font-medium">{user?.name}</div>
              <div className="text-[10.5px] font-mono text-zinc-500 truncate">{user?.email}</div>
              <div className="text-[10px] font-mono text-zinc-500 mt-1">role: {user?.role}</div>
            </div>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                void logout();
              }}
              className="w-full px-3 py-2 text-left text-[12.5px] text-zinc-300 hover:bg-white/[.04] hover:text-rose-300 transition-colors flex items-center gap-2"
            >
              <I.X size={12} /> Sair
            </button>
          </div>
        </>
      )}
    </header>
  );
}

function KpiCard({
  label,
  value,
  sub,
  line,
  lineColor = 'var(--accent)',
  trend,
}: {
  label: string;
  value: string;
  sub: string;
  line: number[];
  lineColor?: string;
  trend?: string;
}) {
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between mb-1">
        <span className="text-[11px] uppercase tracking-wider text-zinc-500">{label}</span>
        {trend && <span className="text-[11px] font-mono text-zinc-500">{trend}</span>}
      </div>
      <div className="flex items-end justify-between gap-3">
        <div>
          <div className="text-[28px] leading-none font-semibold tabnum">{value}</div>
          <div className="mt-1 text-[12px] text-zinc-500">{sub}</div>
        </div>
        <div className="w-[120px]" style={{ color: lineColor }}>
          <Sparkline data={line} w={120} h={36} stroke="currentColor" area />
        </div>
      </div>
    </Card>
  );
}

function ServerCard({ dto, onOpen }: { dto: ServerDTO; onOpen: (dto: ServerDTO) => void }) {
  const s = dtoToDisplay(dto);
  const snap = dto.latestSnapshot;
  const services = snap?.services ?? [];
  const counts = countServices(services);
  // What kind of server is this? Drives which badge we show in the top-right
  // (cPanel version, agent-only/VPS, or "aguardando").
  const detectedPanel = snap?.panels[0];
  const hasPanelData = !!snap?.cpanelVersion;
  const hasAccounts = (snap?.accountsTotal ?? 0) > 0;
  const hasServiceData = services.length > 0;

  let kindBadge: React.ReactNode;
  if (hasPanelData) {
    kindBadge = (
      <Badge tone="panel" mono>
        cP {snap!.cpanelVersion}
      </Badge>
    );
  } else if (detectedPanel) {
    const label = detectedPanel.kind === 'cpanel' ? 'cP' : detectedPanel.kind === 'plesk' ? 'PL' : 'DA';
    // "sem token" é mensagem específica de cPanel (única integração que aceita
    // credencial hoje). Pros outros, só mostra a versão (ou nada).
    const suffix = detectedPanel.version ?? (detectedPanel.kind === 'cpanel' ? 'sem token' : '');
    kindBadge = (
      <Badge tone="warn" mono>
        {label}{suffix ? ` ${suffix}` : ''}
      </Badge>
    );
  } else if (dto.agent.installed) {
    kindBadge = (
      <Badge tone="neutral" mono>
        agent
      </Badge>
    );
  } else {
    kindBadge = (
      <Badge tone="neutral" mono>
        aguardando
      </Badge>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onOpen(dto)}
      className="text-left w-full rounded-md border hairline surface-1 p-3 hover:bg-white/[.025] transition-colors group"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <StatusDot kind={s.status} />
            <span className="font-mono text-[12.5px] text-zinc-100 truncate">{s.short}</span>
          </div>
          <div className="text-[11px] text-zinc-500 truncate mt-0.5">{s.domain}</div>
        </div>
        {kindBadge}
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        <div>
          <div className="text-[10px] uppercase tracking-wider text-zinc-500">Load 1m</div>
          <div className="font-mono text-[12px] tabnum">
            {snap?.loadAvg1 != null ? snap.loadAvg1.toFixed(2) : '—'}
          </div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wider text-zinc-500">Contas</div>
          <div className="font-mono text-[12px] tabnum">{hasAccounts ? snap!.accountsTotal : '—'}</div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wider text-zinc-500">Serv. ok</div>
          <div className="font-mono text-[12px] tabnum">
            {hasServiceData ? (
              <>
                <span className={counts.down > 0 ? 'text-amber-400' : 'text-emerald-400'}>{counts.running}</span>
                <span className="text-zinc-500">/{counts.total}</span>
              </>
            ) : (
              '—'
            )}
          </div>
        </div>
      </div>
      {hasServiceData && (
        <div className="mt-3">
          <ServiceChips services={services} size="xs" />
        </div>
      )}
      <div className="mt-3 flex items-center justify-between text-[11px] font-mono text-zinc-500">
        <span>{s.ip}</span>
        <span>♥ {s.heart}</span>
      </div>
    </button>
  );
}

function HomeScreen({
  servers,
  onOpenServer,
  onSection,
  reload,
}: {
  servers: ServerDTO[];
  onOpenServer: (dto: ServerDTO) => void;
  onSection: (s: DashboardSection) => void;
  reload: () => Promise<void>;
}) {
  const now = useNowTick();
  const totalServers = servers.length;
  const healthy = servers.filter((s) => !s.lastError && s.latestSnapshot).length;
  const errors = servers.filter((s) => !!s.lastError).length;
  const lastCheckedMs = servers.reduce<number | null>((latest, s) => {
    if (!s.lastCheckedAt) return latest;
    const t = new Date(s.lastCheckedAt).getTime();
    return latest == null || t > latest ? t : latest;
  }, null);
  const ageLabel = formatAge(lastCheckedMs, now);
  const baseLine = useMemo(
    () => Array.from({ length: 24 }, (_, i) => 40 + Math.sin(i / 3) * 20 + (i % 4 === 0 ? 8 : 0)),
    [],
  );
  const okLine = useMemo(() => Array.from({ length: 24 }, (_, i) => 70 + Math.cos(i / 2.5) * 8), []);
  const bkLine = useMemo(
    () => Array.from({ length: 24 }, (_, i) => 18 + Math.sin(i / 2) * 6 + (i % 6 === 0 ? -3 : 0)),
    [],
  );
  const ctLine = useMemo(() => Array.from({ length: 24 }, (_, i) => 5 + (i > 16 ? 2 : 0)), []);

  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 3000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="grid grid-cols-12 gap-4 p-5 nice-scroll">
      <div className="col-span-12 flex items-end justify-between">
        <div>
          <h1 className="text-[22px] font-medium tracking-tight">Visão geral</h1>
          <p className="text-[13px] text-zinc-500 mt-0.5 inline-flex items-center gap-1.5">
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 pulse-ok" />
            <span>
              {totalServers} servidor{totalServers === 1 ? '' : 'es'} ·{' '}
              {lastCheckedMs == null ? 'aguardando 1ª coleta' : `última coleta há ${ageLabel}`}
            </span>
          </p>
        </div>
        <div className="flex gap-2">
          <Btn variant="outline" size="md" onClick={() => void reload()}>
            <I.Refresh size={13} /> Atualizar
          </Btn>
          <Btn variant="primary" size="md" onClick={() => onSection('add')}>
            <I.Plus size={13} /> Adicionar servidor
          </Btn>
        </div>
      </div>

      <div className="col-span-12 grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="Total de servidores"
          value={String(totalServers)}
          sub={totalServers === 0 ? 'comece adicionando um' : 'cadastrados no PoC'}
          line={baseLine}
          lineColor="var(--accent)"
          trend="—"
        />
        <KpiCard
          label="Saudáveis"
          value={`${healthy} / ${totalServers || 0}`}
          sub={errors > 0 ? `${errors} com erro de coleta` : 'tudo respondendo'}
          line={okLine}
          lineColor="#10b981"
          trend={tick % 2 === 0 ? 'ao vivo' : 'ao vivo '}
        />
        <KpiCard
          label="Backups 24h"
          value="—"
          sub="aguardando integração"
          line={bkLine}
          lineColor="#06b6d4"
          trend="—"
        />
        <KpiCard
          label="Certs em 30 dias"
          value="—"
          sub="aguardando integração"
          line={ctLine}
          lineColor="#f59e0b"
          trend="—"
        />
      </div>

      <div className="col-span-12 lg:col-span-8 space-y-4">
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between px-4 h-11 border-b hairline">
            <div className="flex items-center gap-3">
              <h2 className="text-[14px] font-medium">Servidores</h2>
              <Badge tone="neutral" mono>
                {totalServers}
              </Badge>
            </div>
            <div className="flex items-center gap-2 text-[12px] text-zinc-500">
              <button
                type="button"
                onClick={() => onSection('servers')}
                className="hover:text-zinc-100 inline-flex items-center gap-1"
              >
                Ver todos <I.ArrowR size={11} />
              </button>
            </div>
          </div>
          {totalServers === 0 ? (
            <div className="p-8 text-center">
              <div className="text-[14px] text-zinc-300 mb-1">Nenhum servidor cadastrado ainda.</div>
              <p className="text-[12.5px] text-zinc-500 mb-4">
                Adicione seu primeiro cPanel/WHM e veja os dados chegando aqui.
              </p>
              <Btn variant="primary" size="md" onClick={() => onSection('add')}>
                <I.Plus size={13} /> Adicionar servidor
              </Btn>
            </div>
          ) : (
            <div className="p-3 grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
              {servers.slice(0, 9).map((dto) => (
                <ServerCard key={dto.id} dto={dto} onOpen={onOpenServer} />
              ))}
            </div>
          )}
        </Card>

        <Card className="p-4">
          <div className="flex items-baseline justify-between mb-3">
            <h2 className="text-[14px] font-medium">Status de backup · últimos 7 dias</h2>
            <div className="flex items-center gap-3 text-[11px] font-mono text-zinc-500">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-sm bg-emerald-500" />
                sucesso
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-sm bg-rose-500" />
                falha
              </span>
            </div>
          </div>
          <BarStack data={BACKUP_TIMELINE} w={760} h={120} />
          <div className="mt-3 grid grid-cols-3 gap-4 text-[12px] pt-3 border-t hairline">
            <div>
              <div className="text-zinc-500 text-[11px] uppercase tracking-wider">Sucesso médio</div>
              <div className="text-zinc-100 mt-0.5 font-mono">98,4%</div>
            </div>
            <div>
              <div className="text-zinc-500 text-[11px] uppercase tracking-wider">Tamanho total</div>
              <div className="text-zinc-100 mt-0.5 font-mono">486,2 GB</div>
            </div>
            <div>
              <div className="text-zinc-500 text-[11px] uppercase tracking-wider">Próx. janela</div>
              <div className="text-zinc-100 mt-0.5 font-mono">02:00 BRT</div>
            </div>
          </div>
        </Card>
      </div>

      <div className="col-span-12 lg:col-span-4">
        <Card className="overflow-hidden h-full">
          <div className="flex items-center justify-between px-4 h-11 border-b hairline">
            <div className="flex items-center gap-2">
              <h2 className="text-[14px] font-medium">Atividade recente</h2>
              <span className="text-[10px] font-mono text-emerald-400">● ao vivo</span>
            </div>
            <Btn variant="ghost" size="sm" className="text-zinc-400">
              Ver tudo
            </Btn>
          </div>
          <div className="p-2 nice-scroll max-h-[680px] overflow-auto">
            {RECENT_ACTIVITY.map((a, i) => (
              <div key={`${a.t}-${a.msg}`} className="relative flex gap-3 px-3 py-2.5">
                <div className="shrink-0 mt-1 relative">
                  <StatusDot kind={a.kind} pulse={i < 1} />
                  {i < RECENT_ACTIVITY.length - 1 && (
                    <span className="absolute left-1/2 top-3 -translate-x-1/2 w-px h-7 bg-white/[.06]" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="text-[12.5px] text-zinc-100 truncate">{a.msg}</span>
                  </div>
                  <div className="text-[11px] text-zinc-500 truncate">{a.detail}</div>
                  <div className="text-[10.5px] font-mono text-zinc-600 mt-0.5">há {a.t}</div>
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}


function ServersScreen({
  servers,
  onOpenServer,
  onSection,
  reload,
}: {
  servers: ServerDTO[];
  onOpenServer: (dto: ServerDTO) => void;
  onSection: (s: DashboardSection) => void;
  reload: () => Promise<void>;
}) {
  const now = useNowTick();
  const { alerts } = useAlerts();
  const [filter, setFilter] = useState<'all' | 'problems'>('all');

  // Agrupa alertas por serverId pra renderizar contagem na linha + cor.
  const alertsByServer = useMemo(() => {
    const m = new Map<number, AlertDTO[]>();
    for (const a of alerts) {
      const arr = m.get(a.serverId) ?? [];
      arr.push(a);
      m.set(a.serverId, arr);
    }
    return m;
  }, [alerts]);

  // Resumo top-level: contagens por severity.
  const counts = useMemo(() => {
    const c = { critical: 0, warning: 0, info: 0 };
    for (const a of alerts) c[a.severity]++;
    return c;
  }, [alerts]);

  const visibleServers =
    filter === 'problems' ? servers.filter((s) => (alertsByServer.get(s.id)?.length ?? 0) > 0) : servers;
  const handleDelete = async (id: number, label: string) => {
    if (!confirm(`Remover servidor "${label}"?`)) return;
    try {
      await api.deleteServer(id);
      await reload();
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    }
  };
  const handleRefresh = async (id: number) => {
    try {
      await api.refreshServer(id);
      await reload();
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    }
  };
  return (
    <div className="p-5 space-y-4">
      <div className="flex items-end justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-[22px] font-medium tracking-tight">Servidores</h1>
          <p className="text-[13px] text-zinc-500 mt-0.5">
            {servers.length} no inventário
            {(counts.critical > 0 || counts.warning > 0) && (
              <>
                {' · '}
                {counts.critical > 0 && (
                  <span className="text-rose-300 font-mono">
                    {counts.critical} crítico{counts.critical === 1 ? '' : 's'}
                  </span>
                )}
                {counts.critical > 0 && counts.warning > 0 && (
                  <span className="text-zinc-600"> · </span>
                )}
                {counts.warning > 0 && (
                  <span className="text-amber-300 font-mono">
                    {counts.warning} aviso{counts.warning === 1 ? '' : 's'}
                  </span>
                )}
              </>
            )}
          </p>
        </div>
        <div className="flex gap-2 items-center flex-wrap">
          {/* Filtro: só com problemas vs todos. Só renderiza o toggle se há
              de fato alertas — evita ruído quando tudo está ok. */}
          {alerts.length > 0 && (
            <div className="inline-flex rounded-md border hairline bg-black/20 overflow-hidden text-[12px] font-mono">
              <button
                type="button"
                onClick={() => setFilter('all')}
                className={`px-3 py-1.5 ${
                  filter === 'all' ? 'bg-white/[.06] text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                todos ({servers.length})
              </button>
              <button
                type="button"
                onClick={() => setFilter('problems')}
                className={`px-3 py-1.5 ${
                  filter === 'problems'
                    ? 'bg-rose-500/15 text-rose-200'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                com problemas ({alertsByServer.size})
              </button>
            </div>
          )}
          <Btn variant="outline" size="md" onClick={() => void reload()}>
            <I.Refresh size={13} /> Atualizar
          </Btn>
          <Btn variant="primary" size="md" onClick={() => onSection('add')}>
            <I.Plus size={13} /> Adicionar
          </Btn>
        </div>
      </div>
      <Card className="overflow-hidden">
        {servers.length === 0 ? (
          <div className="p-10 text-center text-zinc-500">
            Nenhum servidor cadastrado · use <span className="text-zinc-200">Adicionar</span> pra conectar um
            cPanel/WHM.
          </div>
        ) : (
          <div className="overflow-auto">
            <table className="w-full text-[13px]">
              <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
                <tr>
                  {[
                    'Servidor',
                    'Painel',
                    'Grupo',
                    'Load 1m',
                    'Contas',
                    'Disco',
                    'Serviços',
                    'Última coleta',
                    'Alertas',
                    'Status',
                    '',
                  ].map((h) => (
                    <th key={h} className="text-left font-medium px-3 py-2.5 border-b hairline">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleServers.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="px-3 py-10 text-center text-[12.5px] text-zinc-500">
                      Nenhum servidor casa o filtro atual.
                    </td>
                  </tr>
                ) : null}
                {visibleServers.map((dto) => {
                  const d = dtoToDisplay(dto);
                  const snap = dto.latestSnapshot;
                  const lastMs = dto.lastCheckedAt ? new Date(dto.lastCheckedAt).getTime() : null;
                  const serverAlerts = alertsByServer.get(dto.id) ?? [];
                  const sevHighest = serverAlerts.find((a) => a.severity === 'critical')
                    ? 'critical'
                    : serverAlerts.find((a) => a.severity === 'warning')
                      ? 'warning'
                      : serverAlerts.length > 0
                        ? 'info'
                        : null;
                  // Borda colorida na esquerda quando há alerta — sinal sutil
                  // mas suficiente pra varrer a lista.
                  const rowAccent =
                    sevHighest === 'critical'
                      ? 'border-l-2 border-l-rose-500/70'
                      : sevHighest === 'warning'
                        ? 'border-l-2 border-l-amber-500/70'
                        : sevHighest === 'info'
                          ? 'border-l-2 border-l-zinc-500/50'
                          : '';
                  return (
                    <tr
                      key={dto.id}
                      onClick={() => onOpenServer(dto)}
                      className={`border-b hairline last:border-b-0 hover:bg-white/[.025] cursor-pointer ${rowAccent}`}
                    >
                      <td className="px-3 py-2 font-mono">
                        <div className="flex flex-col">
                          <span className="text-zinc-100">{dto.label}</span>
                          <span className="text-[11px] text-zinc-500">{dto.hostname}:{dto.port}</span>
                        </div>
                      </td>
                      <td className="px-3 py-2 font-mono text-zinc-300">
                        {snap?.cpanelVersion ? (
                          <>
                            cPanel <span className="text-zinc-500">{snap.cpanelVersion}</span>
                          </>
                        ) : snap?.panels[0] ? (
                          (() => {
                            const p = snap.panels[0];
                            const label =
                              p.kind === 'cpanel'
                                ? 'cPanel'
                                : p.kind === 'plesk'
                                ? 'Plesk'
                                : p.kind === 'directadmin'
                                ? 'DirectAdmin'
                                : p.kind;
                            // Se temos versão, exibe igual ao caso cPanel (texto
                            // normal + versão em cinza). Sem versão é sinal de
                            // detecção parcial — mantém amarelo pra avisar.
                            return p.version ? (
                              <>
                                {label} <span className="text-zinc-500">{p.version}</span>
                              </>
                            ) : (
                              <span className="text-amber-400 text-[12px]">{label} detectado</span>
                            );
                          })()
                        ) : dto.agent.installed ? (
                          <span className="text-zinc-500 text-[12px]">agent-only</span>
                        ) : (
                          <span className="text-zinc-600">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-zinc-300">{dto.group ?? '—'}</td>
                      <td className="px-3 py-2 font-mono text-[12px] text-zinc-300 tabnum">
                        {snap?.loadAvg1 != null ? snap.loadAvg1.toFixed(2) : '—'}
                      </td>
                      <td className="px-3 py-2 font-mono text-[12px] text-zinc-300 tabnum">
                        {snap?.accountsTotal ?? '—'}
                      </td>
                      <td className="px-3 py-2 font-mono text-[12px] text-zinc-300 tabnum">
                        {snap?.diskUsedMB != null ? `${(snap.diskUsedMB / 1024).toFixed(1)} GB` : '—'}
                      </td>
                      <td className="px-3 py-2">
                        {snap && snap.services.length > 0 ? (
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[11.5px] tabnum text-zinc-400 w-10 text-right">
                              {(() => {
                                const c = countServices(snap.services);
                                return (
                                  <>
                                    <span className={c.down > 0 ? 'text-amber-400' : 'text-emerald-400'}>
                                      {c.running}
                                    </span>
                                    <span className="text-zinc-500">/{c.total}</span>
                                  </>
                                );
                              })()}
                            </span>
                            <ServiceChips services={snap.services} size="xs" />
                          </div>
                        ) : (
                          <span className="text-zinc-600 text-[12px]">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono text-[12px] text-zinc-400">
                        há {formatAge(lastMs, now)}
                      </td>
                      <td className="px-3 py-2 font-mono text-[12px]">
                        {serverAlerts.length === 0 ? (
                          <span className="text-zinc-600">—</span>
                        ) : (
                          <span
                            title={serverAlerts
                              .map((a) => `${a.severity.toUpperCase()}: ${a.title}`)
                              .join('\n')}
                            className={
                              sevHighest === 'critical'
                                ? 'text-rose-300'
                                : sevHighest === 'warning'
                                  ? 'text-amber-300'
                                  : 'text-zinc-400'
                            }
                          >
                            {sevHighest === 'critical' ? '🔴' : sevHighest === 'warning' ? '🟡' : '🔵'}{' '}
                            {serverAlerts.length}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        {dto.lastError ? (
                          <Badge tone="crit" mono>
                            erro
                          </Badge>
                        ) : (
                          <StatusDot kind={d.status} />
                        )}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <Btn variant="ghost" size="sm" onClick={() => void handleRefresh(dto.id)}>
                          <I.Refresh size={11} />
                        </Btn>
                        <Btn variant="ghost" size="sm" onClick={() => void handleDelete(dto.id, dto.label)}>
                          <I.X size={11} />
                        </Btn>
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
  );
}

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-zinc-500 uppercase tracking-wider text-[10.5px]">{k}</span>
      <span className="text-right">{v}</span>
    </div>
  );
}

function WhmCredentialsDialog({
  dto,
  onClose,
  onSuccess,
}: {
  dto: ServerDTO;
  onClose: () => void;
  onSuccess: () => void;
}) {
  // Default port/username come from the detected panel if available.
  const panel = dto.latestSnapshot?.panels[0];
  const defaultPort = panel?.port ?? 2087;
  const [port, setPort] = useState(String(defaultPort));
  const [username, setUsername] = useState('root');
  const [apiToken, setApiToken] = useState('');
  const [insecureTLS, setInsecureTLS] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!apiToken.trim()) {
      setError('cole o api token');
      return;
    }
    setSubmitting(true);
    try {
      await api.addWhmCredentials(dto.id, {
        port: Number.parseInt(port, 10) || 2087,
        username: username.trim() || 'root',
        apiToken: apiToken.trim(),
        insecureTLS,
      });
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const panelLabel =
    panel?.kind === 'cpanel' ? 'cPanel' : panel?.kind === 'plesk' ? 'Plesk' : panel?.kind === 'directadmin' ? 'DirectAdmin' : 'painel';

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 backdrop-blur-sm p-4" role="dialog" aria-modal="true">
      <button type="button" className="absolute inset-0" onClick={onClose} aria-label="Fechar" />
      <form
        onSubmit={submit}
        className="relative w-full max-w-lg rounded-lg border hairline surface-1 shadow-2xl"
      >
        <div className="flex items-center justify-between px-5 h-12 border-b hairline">
          <div className="flex items-center gap-2">
            <I.Lock size={14} className="text-zinc-400" />
            <h2 className="text-[14px] font-medium">Credenciais {panelLabel} · {dto.label}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 grid place-items-center rounded hover:bg-white/[.05]"
            aria-label="Fechar"
          >
            <I.X size={14} />
          </button>
        </div>
        <div className="p-5 space-y-4">
          {panel?.kind === 'cpanel' && (
            <div className="text-[12.5px] text-zinc-400 leading-relaxed">
              No WHM:{' '}
              <span className="font-mono text-zinc-200">Home → Development → Manage API Tokens</span>{' '}
              → criar um token e colar abaixo. O sCenter valida o token na hora.
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="porta" v={port} onChange={setPort} mono />
            <Field label="usuário" v={username} onChange={setUsername} mono />
          </div>
          <Field label="api token" v={apiToken} onChange={setApiToken} mono />
          <label className="flex items-start gap-3 p-3 rounded-md border hairline cursor-pointer">
            <input
              type="checkbox"
              checked={insecureTLS}
              onChange={(e) => setInsecureTLS(e.target.checked)}
              className="mt-0.5 accent-[color:var(--accent)]"
            />
            <div className="flex-1">
              <div className="text-[13px] text-zinc-100">aceitar certificado auto-assinado</div>
              <div className="text-[11.5px] text-zinc-500">
                marque se o painel usa cert auto-emitido (comum em IP direto).
              </div>
            </div>
          </label>

          {error && (
            <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
              {error}
            </div>
          )}

          <div className="flex justify-between items-center pt-3 border-t hairline">
            <Btn type="button" variant="ghost" size="md" onClick={onClose}>
              Cancelar
            </Btn>
            <Btn type="submit" variant="primary" size="md" disabled={submitting} onClick={() => undefined}>
              {submitting ? 'Validando…' : 'Salvar e coletar'} <I.ArrowR size={13} />
            </Btn>
          </div>
        </div>
      </form>
    </div>
  );
}

function AgentInstallDialog({
  dto,
  onClose,
}: {
  dto: ServerDTO;
  onClose: () => void;
}) {
  const [cmd, setCmd] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  // True the moment the agent transitions from "never seen" to "online" while
  // this dialog is open. Drives the success animation + the optional auto-close.
  const wasInstalled = useRef(dto.agent.installed);
  const [justConnected, setJustConnected] = useState(false);
  useEffect(() => {
    if (!wasInstalled.current && dto.agent.installed && dto.agent.online) {
      setJustConnected(true);
    }
    wasInstalled.current = dto.agent.installed;
  }, [dto.agent.installed, dto.agent.online]);

  const load = useCallback(async () => {
    setError(null);
    try {
      // Backend returns the raw token; the install URL is built client-side
      // so it always points at the domain the user is actually using
      // (api.scenter.cloud in prod, localhost via Vite proxy in dev).
      const r = await api.getAgentInstall(dto.id);
      setCmd(agentInstallCommand(r.agentToken));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [dto.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const copy = async () => {
    if (!cmd) return;
    try {
      await navigator.clipboard.writeText(cmd);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // navigator.clipboard might be unavailable on insecure origins. Falls
      // back to a manual select-all hint — the user can copy from the <pre>.
    }
  };

  const regenerate = async () => {
    if (!confirm('Gerar um novo token vai invalidar o anterior. Se você já instalou o agent, ele vai parar de enviar dados até reinstalar. Continuar?')) {
      return;
    }
    setRegenerating(true);
    try {
      await api.regenerateAgentToken(dto.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRegenerating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 backdrop-blur-sm p-4" role="dialog" aria-modal="true">
      <button type="button" className="absolute inset-0" onClick={onClose} aria-label="Fechar" />
      <div className="relative w-full max-w-2xl rounded-lg border hairline surface-1 shadow-2xl">
        <div className="flex items-center justify-between px-5 h-12 border-b hairline">
          <div className="flex items-center gap-2">
            <I.CloudUp size={14} className="text-zinc-400" />
            <h2 className="text-[14px] font-medium">Instalar agent · {dto.label}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 grid place-items-center rounded hover:bg-white/[.05]"
            aria-label="Fechar"
          >
            <I.X size={14} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="text-[12.5px] text-zinc-400 leading-relaxed">
            Conecta no servidor <span className="font-mono text-zinc-200">{dto.hostname}</span> via SSH (com seu
            próprio acesso, não pelo sCenter) e rode o comando abaixo <strong>como root</strong>. O agent
            será instalado em <span className="font-mono text-zinc-300">/opt/scenter</span> e vai começar a
            mandar métricas em ~1 minuto.
          </div>

          {error && (
            <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
              {error}
            </div>
          )}

          <div className="rounded-md border hairline bg-[#070709] overflow-hidden">
            <div className="flex items-center justify-between h-9 px-3 border-b hairline bg-white/[.02]">
              <span className="font-mono text-[11px] text-zinc-500">root@{dto.hostname}</span>
              <button
                type="button"
                onClick={copy}
                disabled={!cmd}
                className="text-[11px] text-zinc-400 hover:text-[color:var(--accent)] inline-flex items-center gap-1 disabled:opacity-50"
              >
                <I.Copy size={11} /> {copied ? 'copiado!' : 'copiar'}
              </button>
            </div>
            <pre className="px-4 py-4 font-mono text-[12px] text-zinc-200 overflow-x-auto whitespace-pre-wrap break-all min-h-[60px]">
              {cmd ? (
                <>
                  <span className="text-[color:var(--accent)]">$</span> {cmd}
                </>
              ) : (
                <span className="text-zinc-500">carregando…</span>
              )}
            </pre>
          </div>

          <div className="rounded-md border hairline bg-white/[.02] px-3 py-2.5 text-[11.5px] text-zinc-400 font-mono leading-relaxed">
            <div className="text-zinc-200 mb-1">o que o instalador faz:</div>
            <div>1. instala curl + cron (se necessário) via apt/yum/dnf</div>
            <div>2. salva o token em <span className="text-zinc-300">/etc/scenter/agent.token</span> (mode 600)</div>
            <div>3. baixa <span className="text-zinc-300">/opt/scenter/agent.sh</span></div>
            <div>4. registra <span className="text-zinc-300">scenter-tick.timer</span> (heartbeat 60s) + <span className="text-zinc-300">scenter-worker.service</span> (task queue) via systemd</div>
            <div>5. dispara o primeiro heartbeat na hora</div>
          </div>

          {justConnected && (
            <div className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3 py-2.5 text-[12.5px] text-emerald-200 flex items-center gap-2 animate-pulse">
              <span className="inline-block w-2 h-2 rounded-full bg-emerald-400 pulse-ok" />
              ✓ agent conectou · v{dto.agent.version ?? '?'} · coletando OS, processos, rede…
            </div>
          )}

          <div className="flex justify-between items-center pt-3 border-t hairline">
            <Btn variant="ghost" size="sm" onClick={() => void regenerate()} disabled={regenerating || !cmd}>
              <I.Refresh size={12} /> {regenerating ? 'Gerando…' : 'Regenerar token'}
            </Btn>
            {/* Status pill matches the header badges: online=verde, offline=âmbar, never=cinza. */}
            {dto.agent.installed ? (
              dto.agent.online ? (
                <div className="inline-flex items-center gap-2 text-[11.5px] font-mono text-emerald-300">
                  <span className="inline-block w-2 h-2 rounded-full bg-emerald-400 pulse-ok" />
                  agent online · v{dto.agent.version ?? '?'}
                </div>
              ) : (
                <div className="inline-flex items-center gap-2 text-[11.5px] font-mono text-amber-300">
                  <span className="inline-block w-2 h-2 rounded-full bg-amber-400" />
                  agent offline · v{dto.agent.version ?? '?'}
                </div>
              )
            ) : (
              <div className="inline-flex items-center gap-2 text-[11.5px] font-mono text-zinc-500">
                <span className="inline-block w-2 h-2 rounded-full bg-zinc-500 animate-pulse" />
                aguardando primeiro heartbeat…
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function ServerDetail({
  dto,
  onBack,
  reload,
}: {
  dto: ServerDTO | null;
  onBack: () => void;
  reload: () => Promise<void>;
}) {
  const [tab, setTab] = useState('overview');
  const [refreshing, setRefreshing] = useState(false);
  const [installOpen, setInstallOpen] = useState(false);
  const [whmCredsOpen, setWhmCredsOpen] = useState(false);
  const [pleskLoading, setPleskLoading] = useState(false);
  const now = useNowTick();
  const triggeredOnOpen = useRef<number | null>(null);

  // When a fresh detail view opens, fire one immediate collection so the user
  // sees current data (vs whatever's in the last cached snapshot). We track
  // by id to avoid re-firing if the dto is just re-rendered.
  useEffect(() => {
    if (!dto || triggeredOnOpen.current === dto.id) return;
    triggeredOnOpen.current = dto.id;
    void api.refreshServer(dto.id).then(() => reload()).catch(() => undefined);
  }, [dto, reload]);

  if (!dto) return null;
  const snap = dto.latestSnapshot;
  const display = dtoToDisplay(dto);
  const lastCheckedMs = dto.lastCheckedAt ? new Date(dto.lastCheckedAt).getTime() : null;
  const ageLabel = formatAge(lastCheckedMs, now);

  const accountsCount = snap?.accountsTotal ?? snap?.accounts.length ?? 0;
  const servicesCount = snap?.services.length ?? 0;
  const ipsCount = snap?.ips.length ?? 0;
  const phpCount = snap?.phpVersions.length ?? 0;
  const hasAgent = dto.agent.installed;

  const certsCount = snap?.certs.length ?? 0;

  const tabs: TabSpec[] = [
    { id: 'overview', label: 'Visão geral' },
    { id: 'charts', label: 'Gráficos' },
    ...(hasAgent ? [{ id: 'security', label: 'Segurança' } as TabSpec] : []),
    ...(hasAgent ? [{ id: 'updates', label: 'Atualizações' } as TabSpec] : []),
    { id: 'accounts', label: 'Contas', count: accountsCount },
    { id: 'services', label: 'Serviços', count: servicesCount },
    { id: 'ips', label: 'IPs', count: ipsCount },
    { id: 'php', label: 'PHP', count: phpCount },
    { id: 'ssl', label: 'SSL', count: certsCount },
    // Aba DNS escondida no MVP — dados continuam coletados (snap.dnsZones)
    // mas duplicam o painel nativo (cPanel/Plesk) sem agregar valor. Pra
    // reativar, basta voltar a entrada aqui.
  ];

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await api.refreshServer(dto.id);
      await reload();
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshing(false);
    }
  };

  /**
   * Plesk Login (SSO): enfileira uma task `plesk_login`, faz polling no
   * status até a task ficar `done`, extrai a URL e abre em nova aba.
   * Timeout: ~25s (a tarefa é instantânea no agent; a maior latência é o
   * próximo ciclo do worker que faz long-poll). Se cair erro, mostra alert.
   */
  const handlePleskLogin = async () => {
    if (pleskLoading) return;
    setPleskLoading(true);
    // Pre-abrimos a janela SEM `noopener` — caso contrário window.open retorna
    // null e perdemos a referência pra setar a URL depois. Depois do redirect
    // limpamos `opener` na nova aba pra evitar tab-nabbing (o Plesk fica sem
    // handle de volta pro dashboard).
    const win = window.open('about:blank', '_blank');
    try {
      if (!win) throw new Error('popup bloqueado — permita popups deste site');
      const task = await api.enqueueTask(dto.id, { tool: 'plesk_login' });
      const deadline = Date.now() + 30_000;
      let result = task;
      while (result.status !== 'done' && result.status !== 'failed' && result.status !== 'expired') {
        if (Date.now() > deadline) throw new Error('timeout aguardando o agent');
        await new Promise((r) => setTimeout(r, 800));
        result = await api.getTask(dto.id, task.id);
      }
      if (result.status !== 'done' || !result.ok) {
        throw new Error(
          result.error ??
            (typeof result.output === 'object' && result.output != null && 'error' in result.output
              ? String((result.output as { error: unknown }).error)
              : 'falha ao gerar URL de login'),
        );
      }
      const url =
        typeof result.output === 'object' && result.output != null && 'url' in result.output
          ? String((result.output as { url: unknown }).url)
          : null;
      if (!url) throw new Error('agent não retornou URL');
      win.location.href = url;
      // Tenta cortar o vínculo após o navigate (pode falhar cross-origin, OK).
      try {
        win.opener = null;
      } catch {
        // ignore
      }
    } catch (err) {
      if (win) win.close();
      alert(`Plesk Login falhou: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPleskLoading(false);
    }
  };

  return (
    <div className="p-5 space-y-4">
      <div className="text-[12px] font-mono text-zinc-500 flex items-center gap-1.5">
        <button type="button" onClick={onBack} className="hover:text-zinc-200">
          Servidores
        </button>
        <I.ChevronR size={11} />
        <span className="text-zinc-300">{dto.label}</span>
      </div>

      <Card className="p-5">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <div className="flex items-center gap-3 flex-wrap">
              <StatusDot kind={display.status} />
              <h1 className="text-[20px] font-mono tracking-tight">{dto.label}</h1>
              {snap?.cpanelVersion ? (
                <Badge tone="panel" mono>
                  cPanel {snap.cpanelVersion}
                </Badge>
              ) : snap?.panels[0] ? (
                <Badge tone="panel" mono>
                  {snap.panels[0].kind === 'cpanel'
                    ? 'cPanel'
                    : snap.panels[0].kind === 'plesk'
                    ? 'Plesk'
                    : snap.panels[0].kind === 'directadmin'
                    ? 'DirectAdmin'
                    : snap.panels[0].kind}
                  {snap.panels[0].version ? ` ${snap.panels[0].version}` : ''}
                </Badge>
              ) : null}
              {dto.lastError ? (
                <Badge tone="crit" mono>
                  whm: erro
                </Badge>
              ) : dto.hasLocalWhm && dto.hasWhmCredentials ? (
                <Badge tone="ok" mono>whm: agent + API</Badge>
              ) : dto.hasLocalWhm ? (
                <Badge tone="ok" mono>whm: via agent</Badge>
              ) : dto.hasWhmCredentials ? (
                <Badge tone="ok" mono>whm: via API</Badge>
              ) : (
                <Badge tone="neutral" mono>whm: aguardando</Badge>
              )}
              {dto.agent.installed ? (
                dto.agent.online ? (
                  <Badge tone="ok" mono>
                    agent: online · v{dto.agent.version ?? '?'}
                  </Badge>
                ) : (
                  <Badge tone="warn" mono>
                    agent: offline há {formatAge(dto.agent.lastSeenAt ? new Date(dto.agent.lastSeenAt).getTime() : null, now)}
                  </Badge>
                )
              ) : (
                <button
                  type="button"
                  onClick={() => setInstallOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[11px] font-mono bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30 hover:bg-amber-500/25 transition-colors"
                >
                  agent: não instalado · ver comando →
                </button>
              )}
            </div>
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[12px] font-mono text-zinc-400">
              <span>
                hostname <span className="text-zinc-200">{snap?.hostname ?? dto.hostname}</span>
              </span>
              <span>
                whm <span className="text-zinc-200">{dto.hostname}:{dto.port}</span>
              </span>
              <span>
                user <span className="text-zinc-200">{dto.username}</span>
              </span>
              {dto.group && (
                <span>
                  grupo <span className="text-zinc-200">{dto.group}</span>
                </span>
              )}
              <span>
                última coleta <span className="text-zinc-200">há {ageLabel}</span>
                <span className="ml-1 inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 align-middle pulse-ok" />
              </span>
            </div>
            {dto.lastError && (
              <div className="mt-3 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-200 font-mono">
                {dto.lastError}
              </div>
            )}
            {dto.hasLocalWhm && dto.hasWhmCredentials && (
              <div className="mt-3 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[12.5px] text-emerald-200 flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2">
                  <I.Check size={14} />
                  Coletando via agent local. Token WHM externo está como fallback — pode remover.
                </span>
                <Btn
                  variant="ghost"
                  size="sm"
                  onClick={async () => {
                    if (!confirm('Remover o token WHM externo? O agent local continua coletando.')) return;
                    try {
                      await api.removeWhmCredentials(dto.id);
                      await reload();
                    } catch (err) {
                      alert(err instanceof Error ? err.message : String(err));
                    }
                  }}
                >
                  <I.X size={12} /> Remover token
                </Btn>
              </div>
            )}
            {/* Banner de "adicionar token" só faz sentido pra cPanel (única
                integração via API token implementada). Pro Plesk/DirectAdmin a
                coleta acontece via CLI local do próprio agent — sem token. */}
            {dto.needsPanelCredentials && snap?.panels[0]?.kind === 'cpanel' && (
              <div className="mt-3 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-[12.5px] text-amber-200 flex items-center justify-between gap-3">
                <span>
                  🔎 O agent detectou <strong>cPanel</strong>
                  {snap.panels[0].version && (
                    <>
                      {' '}
                      <span className="font-mono">{snap.panels[0].version}</span>
                    </>
                  )}{' '}
                  neste servidor. Adicione um API token pra coletar contas, SSL, DNS, etc.
                </span>
                <Btn variant="primary" size="sm" onClick={() => setWhmCredsOpen(true)}>
                  Adicionar token
                </Btn>
              </div>
            )}
          </div>
          <div className="flex gap-2 flex-wrap">
            {!dto.agent.installed && (
              <Btn variant="primary" size="md" onClick={() => setInstallOpen(true)}>
                <I.CloudUp size={13} /> Instalar agent
              </Btn>
            )}
            {dto.agent.installed && (
              <Btn variant="outline" size="md" onClick={() => setInstallOpen(true)}>
                <I.CloudUp size={13} /> Reinstalar
              </Btn>
            )}
            <Btn variant="outline" size="md" onClick={() => void handleRefresh()} disabled={refreshing}>
              <I.Refresh size={13} /> {refreshing ? 'Atualizando…' : 'Atualizar agora'}
            </Btn>
            {/* Botão "abrir painel" muda conforme o painel detectado:
                - cPanel: link direto pra https://host:port (porta WHM, 2087)
                - Plesk: gera URL SSO de uso único via task no agent — porque
                  o login web do Plesk não aceita "abre lá e loga"; precisa
                  do secret efêmero gerado por `plesk login`.
                - Sem painel: esconde o botão. */}
            {(() => {
              const panel = snap?.panels[0];
              const isCpanel = panel?.kind === 'cpanel' || !!snap?.cpanelVersion;
              const isPlesk = panel?.kind === 'plesk';
              if (isCpanel) {
                return (
                  <Btn
                    variant="outline"
                    size="md"
                    onClick={() =>
                      window.open(`https://${dto.hostname}:${dto.port ?? 2087}`, '_blank', 'noopener')
                    }
                  >
                    <I.External size={13} /> Abrir WHM
                  </Btn>
                );
              }
              if (isPlesk && dto.agent.online) {
                return (
                  <Btn
                    variant="outline"
                    size="md"
                    onClick={() => void handlePleskLogin()}
                    disabled={pleskLoading}
                  >
                    <I.External size={13} />{' '}
                    {pleskLoading ? 'Gerando link…' : 'Plesk Login'}
                    <span className="ml-1 inline-block px-1 py-0.5 rounded text-[9px] uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/30">
                      beta
                    </span>
                  </Btn>
                );
              }
              return null;
            })()}
          </div>
        </div>
      </Card>

      <Tabs tabs={tabs} value={tab} onChange={setTab} />

      {!snap && (
        <Card className="p-8 text-center">
          <div className="text-[14px] text-zinc-300">Sem snapshot ainda.</div>
          <p className="text-[12.5px] text-zinc-500 mt-1">
            A primeira coleta acontece em ~1 minuto. Você pode forçar com "Atualizar agora".
          </p>
        </Card>
      )}

      {snap && tab === 'overview' && <ServerOverviewReal dto={dto} />}
      {tab === 'charts' && <ServerChartsTab serverId={dto.id} />}
      {tab === 'security' && <ServerSecurityTab serverId={dto.id} />}
      {tab === 'updates' && <ServerUpdatesTab serverId={dto.id} />}
      {snap && tab === 'accounts' && <ServerAccountsTab snap={snap} />}
      {snap && tab === 'services' && <ServerServicesTab snap={snap} />}
      {snap && tab === 'ips' && <ServerIPsTab snap={snap} />}
      {snap && tab === 'php' && <ServerPHPTab snap={snap} />}
      {snap && tab === 'ssl' && <ServerSSLTab snap={snap} />}
      {snap && tab === 'dns' && <ServerDnsTab snap={snap} />}

      {installOpen && <AgentInstallDialog dto={dto} onClose={() => setInstallOpen(false)} />}
      {whmCredsOpen && (
        <WhmCredentialsDialog
          dto={dto}
          onClose={() => setWhmCredsOpen(false)}
          onSuccess={async () => {
            setWhmCredsOpen(false);
            await reload();
          }}
        />
      )}
    </div>
  );
}

function fmtUptime(sec: number | null): string {
  if (sec == null) return '—';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function fmtKB(kb: number | null): string {
  if (kb == null) return '—';
  if (kb >= 1024 * 1024) return `${(kb / 1024 / 1024).toFixed(1)} GB`;
  if (kb >= 1024) return `${(kb / 1024).toFixed(0)} MB`;
  return `${kb} KB`;
}

/**
 * Visão geral unificada — mescla o conteúdo da antiga aba "Sistema" pra
 * eliminar redundância (load/uptime/OS/kernel/RAM/swap eram duplicados).
 *
 * Estrutura:
 *  - Linha 1 (3 cards): CPU+Carga · RAM/Swap · Sistema/Rede
 *  - Linha 2 (até 2 cards condicionais): Inventário do painel · Serviços
 *  - Tabelas (cada uma só renderiza se tiver dado): Filesystems · Top
 *    processos · Interfaces · Diskstats · RAID
 */
/**
 * Banner de alertas ativos no topo do detalhe. Lista compacta —
 * ícone de severity + título + valor encontrado + idade.
 *
 * Ordenação: critical primeiro, depois warning, depois info. Dentro de cada
 * grupo, mais recente primeiro.
 */
function AlertsBanner({ alerts }: { alerts: AlertDTO[] }) {
  const order: AlertDTO['severity'][] = ['critical', 'warning', 'info'];
  const sorted = [...alerts].sort((a, b) => {
    const sa = order.indexOf(a.severity);
    const sb = order.indexOf(b.severity);
    if (sa !== sb) return sa - sb;
    return new Date(b.triggeredAt).getTime() - new Date(a.triggeredAt).getTime();
  });
  const counts = {
    critical: alerts.filter((a) => a.severity === 'critical').length,
    warning: alerts.filter((a) => a.severity === 'warning').length,
    info: alerts.filter((a) => a.severity === 'info').length,
  };
  const now = useNowTick(60_000);
  // Tom dominante dita borda do banner — critical > warning > info.
  const tone =
    counts.critical > 0 ? 'critical' : counts.warning > 0 ? 'warning' : 'info';
  const toneClass =
    tone === 'critical'
      ? 'border-rose-500/30 bg-rose-500/[.07]'
      : tone === 'warning'
        ? 'border-amber-500/30 bg-amber-500/[.07]'
        : 'border-zinc-500/30 bg-white/[.02]';
  return (
    <Card className={`p-0 overflow-hidden border ${toneClass}`}>
      <div className="px-4 h-11 flex items-center justify-between border-b hairline">
        <div className="flex items-center gap-3">
          <h2 className="text-[14px] font-medium">
            {alerts.length} alerta{alerts.length === 1 ? '' : 's'} ativo
            {alerts.length === 1 ? '' : 's'}
          </h2>
          <div className="flex items-center gap-2 text-[11.5px] font-mono">
            {counts.critical > 0 && (
              <span className="text-rose-300">🔴 {counts.critical}</span>
            )}
            {counts.warning > 0 && (
              <span className="text-amber-300">🟡 {counts.warning}</span>
            )}
            {counts.info > 0 && <span className="text-zinc-400">🔵 {counts.info}</span>}
          </div>
        </div>
      </div>
      <ul className="divide-y hairline">
        {sorted.map((a) => {
          const triggeredMs = new Date(a.triggeredAt).getTime();
          const icon =
            a.severity === 'critical' ? '🔴' : a.severity === 'warning' ? '🟡' : '🔵';
          const titleTone =
            a.severity === 'critical'
              ? 'text-rose-200'
              : a.severity === 'warning'
                ? 'text-amber-200'
                : 'text-zinc-200';
          return (
            <li key={a.id} className="px-4 py-2.5 flex items-start gap-3">
              <span className="text-[14px] mt-0.5">{icon}</span>
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline justify-between gap-3 flex-wrap">
                  <span className={`text-[13px] font-medium ${titleTone}`}>
                    {a.title}
                  </span>
                  <span className="text-[11px] text-zinc-500 font-mono whitespace-nowrap">
                    ativo há {formatAge(triggeredMs, now)}
                  </span>
                </div>
                <p className="text-[12px] text-zinc-400 mt-0.5 leading-snug">
                  {a.message}
                </p>
                {a.found && (
                  <div className="mt-1 text-[11px] text-zinc-500 font-mono">
                    valor: <span className="text-zinc-300">{a.found}</span>
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function ServerOverviewReal({ dto }: { dto: ServerDTO }) {
  const snap = dto.latestSnapshot;
  // Alertas ativos deste servidor — carregados do hook global (que se
  // inscreve em SSE alerts:changed). Filtramos no client em vez de bater
  // numa rota específica pra reusar 1 conexão SSE pra todo o app.
  const { alerts: allAlerts } = useAlerts();
  const myAlerts = useMemo(
    () => allAlerts.filter((a) => a.serverId === dto.id),
    [allAlerts, dto.id],
  );
  if (!snap) return null;

  const totalDiskGB = snap.diskUsedMB != null ? (snap.diskUsedMB / 1024).toFixed(1) : '—';
  const services = snap.services;
  const running = services.filter((s) => s.running).length;
  const installed = services.filter((s) => s.installed).length;
  const issues = services.filter((s) => s.installed && !s.running).length;
  const monitored = services.filter((s) => s.monitored).length;
  const ramPct =
    snap.ramTotalKB && snap.ramUsedKB ? Math.round((snap.ramUsedKB / snap.ramTotalKB) * 100) : null;
  const swapPct =
    snap.swapTotalKB && snap.swapTotalKB > 0 && snap.swapUsedKB
      ? Math.round((snap.swapUsedKB / snap.swapTotalKB) * 100)
      : null;

  // O painel detectado pode ser cPanel, Plesk ou DirectAdmin. Pra cPanel
  // usamos os campos clássicos (phpVersions, features); pros outros, só
  // accounts/disk/ips. Mostra o card só se tem QUALQUER dado de painel.
  const panel = snap.panels[0];
  const hasPanelData =
    !!snap.cpanelVersion ||
    (snap.accountsTotal ?? 0) > 0 ||
    (panel != null && panel.kind !== 'cpanel');
  const panelLabel = snap.cpanelVersion
    ? `cPanel ${snap.cpanelVersion}`
    : panel?.kind === 'plesk'
      ? `Plesk${panel.version ? ` ${panel.version}` : ''}`
      : panel?.kind === 'directadmin'
        ? `DirectAdmin${panel.version ? ` ${panel.version}` : ''}`
        : panel?.kind === 'cpanel'
          ? `cPanel${panel.version ? ` ${panel.version}` : ''}`
          : 'painel';

  const hasAgent = dto.agent.installed;

  // Disco principal: tenta `/` primeiro (root); senão pega o filesystem com
  // maior totalKB (heurística pra ignorar /boot, tmpfs etc). Independe de
  // painel — útil principalmente em agent-only onde diskUsedMB é null.
  const mainDisk = (() => {
    const fs = snap.filesystems ?? [];
    if (fs.length === 0) return null;
    const root = fs.find((f) => f.mount === '/');
    if (root && root.totalKB > 0) return root;
    return [...fs].sort((a, b) => b.totalKB - a.totalKB)[0] ?? null;
  })();
  const diskPct =
    mainDisk && mainDisk.totalKB > 0
      ? Math.round((mainDisk.usedKB / mainDisk.totalKB) * 100)
      : null;

  return (
    <div className="space-y-4">
      {/* Alertas ativos — card no topo, fica acima dos cards de métrica.
          Lista compacta com até 5 alertas; resto cai num "ver mais". */}
      {myAlerts.length > 0 && <AlertsBanner alerts={myAlerts} />}

      {/* Aviso quando não tem agent — nada do bloco "Sistema" populará */}
      {!hasAgent && (
        <Card className="p-4 border-dashed">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">Sistema</div>
          <p className="text-[12.5px] text-zinc-400 mt-1 leading-relaxed">
            Sem agent instalado — métricas de OS, RAM, processos, rede e filesystems aparecem
            depois que o agent for instalado neste servidor.
          </p>
        </Card>
      )}

      <div className="grid grid-cols-12 gap-4">
        {/* CPU + Carga */}
        <Card className={`col-span-12 md:col-span-6 ${mainDisk ? 'lg:col-span-3' : 'lg:col-span-4'} p-4`}>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">CPU & Carga</div>
          <div className="mt-2 text-[14px] font-mono text-zinc-100 truncate">
            {snap.cpuModel ?? '—'}
          </div>
          <div className="text-[11.5px] text-zinc-500 font-mono">
            {snap.cpuCores ?? '—'} cores
            {snap.cpuMHz != null ? ` · ${Math.round(snap.cpuMHz)} MHz` : ''}
            {snap.cpuPct != null ? ` · ${snap.cpuPct.toFixed(1)}% uso` : ''}
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            {(
              [
                ['1m', snap.loadAvg1],
                ['5m', snap.loadAvg5],
                ['15m', snap.loadAvg15],
              ] as const
            ).map(([l, v]) => (
              <div key={l}>
                <div className="text-[10px] uppercase tracking-wider text-zinc-500">{l}</div>
                <div className="font-mono text-[16px] tabnum text-zinc-100">
                  {v != null ? v.toFixed(2) : '—'}
                </div>
              </div>
            ))}
          </div>
        </Card>

        {/* RAM + Swap */}
        <Card className={`col-span-12 md:col-span-6 ${mainDisk ? 'lg:col-span-3' : 'lg:col-span-4'} p-4`}>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">Memória</div>
          <div className="mt-2 flex items-baseline gap-2">
            <div className="text-[22px] font-semibold tabnum">{ramPct != null ? `${ramPct}%` : '—'}</div>
            <div className="text-[11.5px] text-zinc-500 font-mono">
              {fmtKB(snap.ramUsedKB)} / {fmtKB(snap.ramTotalKB)}
            </div>
          </div>
          <div className="mt-2 h-1.5 rounded-full bg-white/[.06] overflow-hidden">
            <div
              className={`h-full rounded-full ${
                (ramPct ?? 0) > 90 ? 'bg-rose-400' : (ramPct ?? 0) > 75 ? 'bg-amber-400' : 'bg-emerald-400'
              }`}
              style={{ width: `${Math.min(100, ramPct ?? 0)}%` }}
            />
          </div>
          <div className="mt-3 text-[11.5px] text-zinc-500 font-mono space-y-1">
            <div>cache: {fmtKB(snap.ramCachedKB)}</div>
            <div>
              swap: {fmtKB(snap.swapUsedKB)} / {fmtKB(snap.swapTotalKB)}
              {swapPct != null ? ` (${swapPct}%)` : ''}
            </div>
          </div>
        </Card>

        {/* Disco — filesystem principal (root ou maior). Independe de painel,
            aparece sempre que o agent reportou ao menos 1 filesystem. */}
        {mainDisk && (
          <Card className="col-span-12 md:col-span-6 lg:col-span-3 p-4">
            <div className="text-[11px] uppercase tracking-wider text-zinc-500">Disco</div>
            <div className="mt-2 flex items-baseline gap-2">
              <div className="text-[22px] font-semibold tabnum">
                {diskPct != null ? `${diskPct}%` : '—'}
              </div>
              <div className="text-[11.5px] text-zinc-500 font-mono truncate">
                {fmtKB(mainDisk.usedKB)} / {fmtKB(mainDisk.totalKB)}
              </div>
            </div>
            <div className="mt-2 h-1.5 rounded-full bg-white/[.06] overflow-hidden">
              <div
                className={`h-full rounded-full ${
                  (diskPct ?? 0) > 90
                    ? 'bg-rose-400'
                    : (diskPct ?? 0) > 75
                      ? 'bg-amber-400'
                      : 'bg-emerald-400'
                }`}
                style={{ width: `${Math.min(100, diskPct ?? 0)}%` }}
              />
            </div>
            <div className="mt-3 text-[11.5px] text-zinc-500 font-mono space-y-1">
              <div className="truncate">
                mount: <span className="text-zinc-300">{mainDisk.mount}</span>
              </div>
              <div>
                fs: <span className="text-zinc-300">{mainDisk.fs}</span>
                {snap.filesystems.length > 1 && (
                  <span className="text-zinc-500"> · +{snap.filesystems.length - 1} outros</span>
                )}
              </div>
            </div>
          </Card>
        )}

        {/* Sistema + Rede */}
        <Card className={`col-span-12 md:col-span-6 ${mainDisk ? 'lg:col-span-3' : 'lg:col-span-4'} p-4`}>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">Sistema</div>
          <div className="mt-2 space-y-1.5 text-[12px] font-mono">
            <Row k="OS" v={<span className="text-zinc-200 truncate">{snap.osRelease ?? '—'}</span>} />
            <Row k="kernel" v={<span className="text-zinc-200">{snap.kernel ?? '—'}</span>} />
            <Row k="uptime" v={<span className="text-zinc-200">{fmtUptime(snap.uptimeSec)}</span>} />
            <Row
              k="ping"
              v={
                <span className="text-zinc-200">
                  {snap.pingLatencyMs != null ? `${snap.pingLatencyMs.toFixed(1)} ms` : '—'}
                </span>
              }
            />
            <Row k="conexões" v={<span className="text-zinc-200">{snap.connCount ?? '—'}</span>} />
            <Row k="ssh" v={<span className="text-zinc-200">{snap.sshSessions ?? '—'}</span>} />
            <Row
              k="fd"
              v={
                <span className="text-zinc-200">
                  {snap.fdUsed ?? '—'}
                  {snap.fdMax ? ` / ${snap.fdMax}` : ''}
                </span>
              }
            />
          </div>
        </Card>

        {/* Inventário do painel (quando há) */}
        {hasPanelData && (
          <Card className="col-span-12 lg:col-span-6 p-4">
            <div className="text-[11px] uppercase tracking-wider text-zinc-500">
              {panelLabel}
            </div>
            <div className="mt-2 space-y-1.5 text-[12px] font-mono">
              <Row
                k="contas"
                v={<span className="text-zinc-200">{snap.accountsTotal ?? '—'}</span>}
              />
              <Row k="disco usado" v={<span className="text-zinc-200">{totalDiskGB} GB</span>} />
              <Row k="ips" v={<span className="text-zinc-200">{snap.ips.length}</span>} />
              <Row k="php versões" v={<span className="text-zinc-200">{snap.phpVersions.length}</span>} />
              {snap.cpanelFeaturesCount != null && (
                <Row
                  k="cpanel features"
                  v={<span className="text-zinc-200">{snap.cpanelFeaturesCount}</span>}
                />
              )}
            </div>
          </Card>
        )}

        {/* Serviços (quando há) */}
        {services.length > 0 && (
          <Card className={`col-span-12 ${hasPanelData ? 'lg:col-span-6' : 'lg:col-span-12'} p-4`}>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500">Serviços</div>
            <div className="mt-2 grid grid-cols-4 gap-3 text-center">
              <div>
                <div className="text-[10px] uppercase tracking-wider text-zinc-500">rodando</div>
                <div className="font-mono text-[20px] tabnum text-emerald-400">{running}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-zinc-500">instalados</div>
                <div className="font-mono text-[20px] tabnum text-zinc-200">{installed}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-zinc-500">parados</div>
                <div
                  className={`font-mono text-[20px] tabnum ${
                    issues > 0 ? 'text-amber-400' : 'text-zinc-200'
                  }`}
                >
                  {issues}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-zinc-500">monitorado</div>
                <div className="font-mono text-[20px] tabnum text-zinc-200">{monitored}</div>
              </div>
            </div>
          </Card>
        )}
      </div>

      {/* ── Tabelas: cada uma só aparece se tiver dado ─────────────────── */}

      {snap.filesystems.length > 0 && (
        <Card className="overflow-hidden">
          <div className="px-4 h-11 flex items-center border-b hairline">
            <h2 className="text-[14px] font-medium">Filesystems</h2>
          </div>
          <table className="w-full text-[12.5px]">
            <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
              <tr>
                {['Mount', 'FS', 'Total', 'Usado', '% usado', 'Inodes', '% inodes'].map((h) => (
                  <th key={h} className="text-left font-medium px-3 py-2 border-b hairline">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {snap.filesystems.map((f) => {
                const pct = f.totalKB > 0 ? Math.round((f.usedKB / f.totalKB) * 100) : 0;
                const inodePct =
                  f.inodesTotal && f.inodesUsed != null && f.inodesTotal > 0
                    ? Math.round((f.inodesUsed / f.inodesTotal) * 100)
                    : null;
                const tone = pct > 90 ? 'text-rose-400' : pct > 75 ? 'text-amber-400' : 'text-emerald-400';
                return (
                  <tr key={f.mount} className="border-b hairline last:border-b-0">
                    <td className="px-3 py-1.5 font-mono text-zinc-100">{f.mount}</td>
                    <td className="px-3 py-1.5 font-mono text-zinc-400">{f.fs}</td>
                    <td className="px-3 py-1.5 font-mono text-zinc-300 tabnum">{fmtKB(f.totalKB)}</td>
                    <td className="px-3 py-1.5 font-mono text-zinc-300 tabnum">{fmtKB(f.usedKB)}</td>
                    <td className="px-3 py-1.5 font-mono tabnum">
                      <span className={tone}>{pct}%</span>
                    </td>
                    <td className="px-3 py-1.5 font-mono text-zinc-400 tabnum">
                      {f.inodesUsed ?? '—'}
                      {f.inodesTotal ? ` / ${f.inodesTotal}` : ''}
                    </td>
                    <td className="px-3 py-1.5 font-mono text-zinc-400 tabnum">
                      {inodePct != null ? `${inodePct}%` : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}

      {/* Detalhes técnicos — colapsados por default. São úteis em troubleshoot
          mas poluem o overview de uso diário. */}
      {(snap.processes.length > 0 ||
        snap.interfaces.length > 0 ||
        snap.diskstats.length > 0 ||
        snap.mdadm.length > 0) && (
        <details className="group">
          <summary className="cursor-pointer select-none text-[12.5px] text-zinc-400 hover:text-zinc-200 inline-flex items-center gap-1.5 font-mono">
            <span className="inline-block transition-transform group-open:rotate-90">▸</span>
            detalhes técnicos
            <span className="text-zinc-600">
              · {snap.processes.length} processos · {snap.interfaces.length} ifaces · {snap.diskstats.length} disks
              {snap.mdadm.length > 0 && ` · ${snap.mdadm.length} RAID`}
            </span>
          </summary>
          <div className="mt-3 space-y-4">
      {snap.processes.length > 0 && (
        <Card className="overflow-hidden">
          <div className="px-4 h-11 flex items-center border-b hairline">
            <h2 className="text-[14px] font-medium">Top processos</h2>
          </div>
          <table className="w-full text-[12.5px]">
            <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
              <tr>
                {['PID', 'User', 'CPU%', 'MEM%', 'RSS', 'Comando'].map((h) => (
                  <th key={h} className="text-left font-medium px-3 py-2 border-b hairline">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {snap.processes.map((p) => (
                <tr key={p.pid} className="border-b hairline last:border-b-0">
                  <td className="px-3 py-1.5 font-mono text-zinc-200 tabnum">{p.pid}</td>
                  <td className="px-3 py-1.5 font-mono text-zinc-400">{p.user}</td>
                  <td className="px-3 py-1.5 font-mono text-zinc-300 tabnum">{p.cpuPct.toFixed(1)}</td>
                  <td className="px-3 py-1.5 font-mono text-zinc-300 tabnum">{p.memPct.toFixed(1)}</td>
                  <td className="px-3 py-1.5 font-mono text-zinc-400 tabnum">{fmtKB(p.rssKB)}</td>
                  <td className="px-3 py-1.5 font-mono text-zinc-200 truncate max-w-md">{p.cmd}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {snap.interfaces.length > 0 && (
        <Card className="overflow-hidden">
          <div className="px-4 h-11 flex items-center border-b hairline">
            <h2 className="text-[14px] font-medium">Interfaces de rede</h2>
          </div>
          <table className="w-full text-[12.5px]">
            <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
              <tr>
                {['Interface', 'RX', 'TX'].map((h) => (
                  <th key={h} className="text-left font-medium px-3 py-2 border-b hairline">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {snap.interfaces.map((i) => (
                <tr key={i.name} className="border-b hairline last:border-b-0">
                  <td className="px-3 py-1.5 font-mono text-zinc-200">{i.name}</td>
                  <td className="px-3 py-1.5 font-mono text-zinc-300 tabnum">
                    {(i.rxBytes / 1024 / 1024 / 1024).toFixed(2)} GB
                  </td>
                  <td className="px-3 py-1.5 font-mono text-zinc-300 tabnum">
                    {(i.txBytes / 1024 / 1024 / 1024).toFixed(2)} GB
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {snap.diskstats.length > 0 && (
        <Card className="overflow-hidden">
          <div className="px-4 h-11 flex items-center border-b hairline">
            <h2 className="text-[14px] font-medium">Diskstats</h2>
          </div>
          <table className="w-full text-[12.5px]">
            <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
              <tr>
                {['Device', 'Reads', 'Writes', 'Sectors lidos', 'Sectors escritos'].map((h) => (
                  <th key={h} className="text-left font-medium px-3 py-2 border-b hairline">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {snap.diskstats.map((d) => (
                <tr key={d.device} className="border-b hairline last:border-b-0">
                  <td className="px-3 py-1.5 font-mono text-zinc-200">{d.device}</td>
                  <td className="px-3 py-1.5 font-mono text-zinc-300 tabnum">
                    {d.readsCompleted.toLocaleString()}
                  </td>
                  <td className="px-3 py-1.5 font-mono text-zinc-300 tabnum">
                    {d.writesCompleted.toLocaleString()}
                  </td>
                  <td className="px-3 py-1.5 font-mono text-zinc-400 tabnum">
                    {d.sectorsRead.toLocaleString()}
                  </td>
                  <td className="px-3 py-1.5 font-mono text-zinc-400 tabnum">
                    {d.sectorsWritten.toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {snap.mdadm.length > 0 && (
        <Card className="overflow-hidden">
          <div className="px-4 h-11 flex items-center border-b hairline">
            <h2 className="text-[14px] font-medium">RAID (mdadm)</h2>
          </div>
          <table className="w-full text-[12.5px]">
            <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
              <tr>
                {['Array', 'Nível', 'Estado', 'Membros'].map((h) => (
                  <th key={h} className="text-left font-medium px-3 py-2 border-b hairline">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {snap.mdadm.map((m) => (
                <tr key={m.name} className="border-b hairline last:border-b-0">
                  <td className="px-3 py-1.5 font-mono text-zinc-200">{m.name}</td>
                  <td className="px-3 py-1.5 font-mono text-zinc-300">{m.level ?? '—'}</td>
                  <td className="px-3 py-1.5 font-mono text-zinc-300">{m.state}</td>
                  <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">
                    {m.members.join(', ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
          </div>
        </details>
      )}
    </div>
  );
}


/**
 * Aba "Segurança" — exibe o último relatório do checklist enviado pelo agent.
 * V1: read-only, sem botão de aplicar fix. Auditoria roda no agent a cada
 * ~10min; aqui apenas refrescamos a leitura do backend (snapshot mais
 * recente com securityJson populado).
 */
function ServerSecurityTab({ serverId }: { serverId: number }) {
  const [report, setReport] = useState<SecurityAuditReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await api.getSecurity(serverId);
      setReport(r.report);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [serverId]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">carregando…</div>;
  }

  if (!report) {
    return (
      <div className="p-5 max-w-3xl">
        <Card className="p-5 text-[13px] text-zinc-300 space-y-3">
          <div className="font-medium text-zinc-100 text-[14px]">
            Nenhuma auditoria de segurança recebida ainda
          </div>
          <div className="text-zinc-500 text-[12.5px]">
            O agent roda o checklist a cada ~10 minutos. Se você acabou de
            instalar o agent, aguarde o primeiro ciclo. Verifique também se o
            agent está rodando como root (alguns checks dependem de leitura
            privilegiada).
          </div>
          <Btn variant="ghost" size="sm" onClick={() => void load()}>
            <I.Refresh size={11} /> recarregar
          </Btn>
          {error && (
            <div className="text-rose-300 font-mono text-[11.5px]">{error}</div>
          )}
        </Card>
      </div>
    );
  }

  const counts = report.checks.reduce<Record<SecurityCheckStatus, number>>(
    (acc, c) => {
      acc[c.status] = (acc[c.status] ?? 0) + 1;
      return acc;
    },
    { pass: 0, fail: 0, warn: 0, unknown: 0 },
  );

  const order: SecurityCheckStatus[] = ['fail', 'warn', 'unknown', 'pass'];
  const sorted = [...report.checks].sort(
    (a, b) => order.indexOf(a.status) - order.indexOf(b.status),
  );

  return (
    <div className="p-5 max-w-4xl space-y-4">
      <div className="flex items-baseline justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-[18px] font-medium tracking-tight">Checklist de segurança</h2>
          <p className="text-[12px] text-zinc-500 mt-0.5 font-mono">
            coletado em {new Date(report.collectedAt).toLocaleString('pt-BR')} · v{report.version}
          </p>
        </div>
        <Btn variant="ghost" size="sm" onClick={() => void load()}>
          <I.Refresh size={11} /> recarregar
        </Btn>
      </div>

      <div className="grid grid-cols-4 gap-2">
        <SecurityCountCard status="fail" count={counts.fail} />
        <SecurityCountCard status="warn" count={counts.warn} />
        <SecurityCountCard status="unknown" count={counts.unknown} />
        <SecurityCountCard status="pass" count={counts.pass} />
      </div>

      <Card className="p-0 overflow-hidden">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wider text-zinc-500 border-b hairline">
              <th className="px-3 py-2 w-20">status</th>
              <th className="px-3 py-2">item</th>
              <th className="px-3 py-2 w-32">encontrado</th>
              <th className="px-3 py-2 w-28">esperado</th>
              <th className="px-3 py-2 w-20">severidade</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((c) => (
              <SecurityCheckRow key={c.id} check={c} />
            ))}
          </tbody>
        </table>
      </Card>

      <div className="text-[11px] text-zinc-500 font-mono">
        v1: somente detecção · aplicar correção ainda não é automático
      </div>
    </div>
  );
}

function SecurityCountCard({ status, count }: { status: SecurityCheckStatus; count: number }) {
  const cfg = SECURITY_STATUS_STYLES[status];
  return (
    <div className={`rounded-md border ${cfg.border} ${cfg.bg} px-3 py-2`}>
      <div className="text-[10.5px] uppercase tracking-wider text-zinc-400">{cfg.label}</div>
      <div className={`text-[22px] font-semibold tabnum mt-0.5 ${cfg.text}`}>{count}</div>
    </div>
  );
}

function SecurityCheckRow({ check }: { check: SecurityCheckResult }) {
  const cfg = SECURITY_STATUS_STYLES[check.status];
  const sev =
    check.severity === 'high'
      ? 'text-rose-300'
      : check.severity === 'medium'
      ? 'text-amber-300'
      : 'text-zinc-400';
  return (
    <tr className="border-b hairline last:border-b-0 hover:bg-white/[.02]">
      <td className="px-3 py-2.5">
        <span
          className={`inline-flex items-center justify-center px-1.5 py-0.5 rounded text-[10.5px] font-mono uppercase tracking-wider border ${cfg.border} ${cfg.bg} ${cfg.text}`}
        >
          {cfg.label}
        </span>
      </td>
      <td className="px-3 py-2.5">
        <div className="text-zinc-100">{check.label}</div>
        {check.detail && (
          <div className="text-[11.5px] text-zinc-500 mt-0.5">{check.detail}</div>
        )}
      </td>
      <td className="px-3 py-2.5 font-mono text-[12px] text-zinc-300 break-all">
        {check.found ?? '—'}
      </td>
      <td className="px-3 py-2.5 font-mono text-[12px] text-zinc-400">
        {check.expected ?? '—'}
      </td>
      <td className={`px-3 py-2.5 font-mono text-[11.5px] uppercase tracking-wider ${sev}`}>
        {check.severity}
      </td>
    </tr>
  );
}

const SECURITY_STATUS_STYLES: Record<
  SecurityCheckStatus,
  { label: string; border: string; bg: string; text: string }
> = {
  pass: {
    label: 'ok',
    border: 'border-emerald-500/30',
    bg: 'bg-emerald-500/10',
    text: 'text-emerald-200',
  },
  fail: {
    label: 'falha',
    border: 'border-rose-500/30',
    bg: 'bg-rose-500/10',
    text: 'text-rose-200',
  },
  warn: {
    label: 'aviso',
    border: 'border-amber-500/30',
    bg: 'bg-amber-500/10',
    text: 'text-amber-200',
  },
  unknown: {
    label: 'n/d',
    border: 'border-zinc-500/30',
    bg: 'bg-white/[.03]',
    text: 'text-zinc-300',
  },
};

/**
 * Aba "Atualizações" — lista os pacotes pendentes de update.
 *
 * O agent coleta a lista local do cache do gerenciador (apt/dnf/zypper) a
 * cada ~1h e faz refresh dos metadados 1x/24h sozinho. O botão "Atualizar
 * agora" enfileira uma task `package_updates_refresh` que força o refresh
 * imediato — depois fazemos polling no GET até ver um `collectedAt` mais
 * novo que o atual.
 */
/**
 * Modal genérico simples — backdrop + card centralizado + título + close.
 * Usado por features ad-hoc (apply updates, etc) sem precisar de um diálogo
 * dedicado.
 */
function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/60 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
    >
      <button
        type="button"
        className="absolute inset-0"
        onClick={onClose}
        aria-label="Fechar"
      />
      <div className="relative w-full max-w-lg rounded-lg border hairline surface-1 shadow-2xl">
        <div className="flex items-center justify-between px-5 h-12 border-b hairline">
          <h2 className="text-[14px] font-medium">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-zinc-400 hover:text-zinc-200"
            aria-label="Fechar"
          >
            <I.X size={14} />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

/**
 * Modal-terminal: renderiza um log monoespaçado que vai crescendo, com
 * auto-scroll pra última linha. Usado pra mostrar `apt upgrade`, `dnf
 * upgrade`, etc, em tempo real.
 *
 * `tone` afeta a cor do dot/header:
 *   - running: amarelo pulsando
 *   - ok: verde
 *   - fail: vermelho
 */
function TerminalModal({
  title,
  running,
  tone,
  log,
  onClose,
}: {
  title: string;
  running: boolean;
  tone: 'running' | 'ok' | 'fail';
  log: string;
  onClose: () => void;
}) {
  const scrollRef = useRef<HTMLPreElement | null>(null);
  // Mantém o scroll na ponta enquanto novos chunks chegam, MAS só se o
  // usuário já está perto do fim (não quebra a leitura manual).
  const userScrolled = useRef(false);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (!userScrolled.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [log]);
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    userScrolled.current = !nearBottom;
  };

  const dotColor =
    tone === 'running'
      ? 'bg-amber-400 animate-pulse'
      : tone === 'ok'
        ? 'bg-emerald-400'
        : 'bg-rose-400';

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
    >
      <button
        type="button"
        className="absolute inset-0"
        onClick={onClose}
        aria-label="Fechar"
      />
      <div className="relative w-full max-w-3xl rounded-lg border hairline surface-1 shadow-2xl flex flex-col max-h-[85vh]">
        <div className="flex items-center justify-between px-5 h-12 border-b hairline shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className={`inline-block w-2 h-2 rounded-full ${dotColor} shrink-0`} />
            <h2 className="text-[13.5px] font-medium truncate">{title}</h2>
          </div>
          {!running && (
            <button
              type="button"
              onClick={onClose}
              className="text-zinc-400 hover:text-zinc-200"
              aria-label="Fechar"
            >
              <I.X size={14} />
            </button>
          )}
        </div>
        <pre
          ref={scrollRef}
          onScroll={onScroll}
          className="flex-1 bg-black/80 p-4 text-[11.5px] font-mono text-zinc-200 leading-relaxed overflow-auto whitespace-pre-wrap break-all min-h-[280px]"
        >
          {log || (running ? '⏳ aguardando primeira saída do agent…' : '(vazio)')}
          {running && <span className="inline-block w-2 h-3.5 ml-0.5 bg-zinc-300 animate-pulse align-text-bottom" />}
        </pre>
        <div className="px-5 h-10 border-t hairline flex items-center justify-between text-[11px] text-zinc-500 font-mono shrink-0">
          <span>
            {running
              ? 'streaming · não feche a aba enquanto roda'
              : `${log.length.toLocaleString('pt-BR')} chars`}
          </span>
          {!running && (
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(log);
              }}
              className="text-zinc-400 hover:text-zinc-200"
            >
              copiar log
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function ServerUpdatesTab({ serverId }: { serverId: number }) {
  const [report, setReport] = useState<PackageUpdatesReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState<string | null>(null);
  // Estado do "aplicar updates" — destrutivo, com confirm dupla.
  const [applyOpen, setApplyOpen] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyConfirmText, setApplyConfirmText] = useState('');
  // Log streaming durante a execução (atualizado por polling da task).
  const [applyLog, setApplyLog] = useState('');
  const [applyResult, setApplyResult] = useState<{
    ok: boolean;
    exitCode: number;
    head: string;
    tail: string;
    manager: string;
    log: string;
  } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await api.getPackageUpdates(serverId);
      setReport(r.report);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [serverId]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setError(null);
    const prevCollectedAt = report?.collectedAt ?? null;
    try {
      // Dispara a task que força refresh + invalida o cache do probe pra o
      // próximo tick rodar mesmo dentro da janela de 1h.
      const task = await api.enqueueTask(serverId, { tool: 'package_updates_refresh' });
      // Espera a task terminar (refresh dos metadados pode levar até ~60s).
      const taskDeadline = Date.now() + 75_000;
      let t = task;
      while (
        t.status !== 'done' &&
        t.status !== 'failed' &&
        t.status !== 'expired' &&
        Date.now() < taskDeadline
      ) {
        await new Promise((r) => setTimeout(r, 1500));
        t = await api.getTask(serverId, task.id);
      }
      if (t.status !== 'done' || !t.ok) {
        const out = t.output as { error?: unknown } | null;
        throw new Error(t.error ?? (out?.error ? String(out.error) : 'refresh falhou'));
      }
      // Agora aguarda o próximo heartbeat trazer o packageUpdatesJson novo.
      // O agent invalidou o cache (pkg_ts), então no próximo tick (≤60s) ele
      // emite a lista atualizada. Faço polling de ~90s.
      const pollDeadline = Date.now() + 90_000;
      while (Date.now() < pollDeadline) {
        await new Promise((r) => setTimeout(r, 3000));
        const r = await api.getPackageUpdates(serverId);
        if (r.report && r.report.collectedAt !== prevCollectedAt) {
          setReport(r.report);
          return;
        }
      }
      // Timeout: relê uma última vez, sem garantia que veio o novo.
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshing(false);
    }
  };

  /**
   * Aplica todos os updates pendentes via task `package_apply_updates`. A
   * task pode demorar minutos — usamos polling com timeout generoso (30min)
   * e exibimos o output no modal quando termina. Após sucesso, dispara um
   * refresh automático pra atualizar a lista.
   */
  const applyUpdates = async () => {
    if (applying) return;
    setApplying(true);
    setApplyResult(null);
    setApplyLog('');
    setError(null);
    try {
      const task = await api.enqueueTask(serverId, { tool: 'package_apply_updates' });
      const deadline = Date.now() + 30 * 60_000; // 30min
      let t = task;
      // Polling rápido (1.5s) pra capturar chunks de log enquanto a task roda.
      // Agent posta deltas a cada 1.5s no /tasks/:id/append.
      while (
        t.status !== 'done' &&
        t.status !== 'failed' &&
        t.status !== 'expired' &&
        Date.now() < deadline
      ) {
        await new Promise((r) => setTimeout(r, 1500));
        t = await api.getTask(serverId, task.id);
        if (t.outputLog != null) setApplyLog(t.outputLog);
      }
      if (t.status !== 'done') {
        throw new Error(t.error ?? `tarefa terminou com status ${t.status}`);
      }
      const out = (t.output ?? {}) as {
        ok?: boolean;
        exitCode?: number;
        manager?: string;
        head?: string;
        tail?: string;
        error?: string;
      };
      if (out.error) throw new Error(out.error);
      setApplyResult({
        ok: !!out.ok,
        exitCode: out.exitCode ?? -1,
        manager: out.manager ?? '?',
        head: out.head ?? '',
        tail: out.tail ?? '',
        log: t.outputLog ?? '',
      });
      // Refresh em background pra atualizar a lista.
      void (async () => {
        await new Promise((r) => setTimeout(r, 4000));
        await load();
      })();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setApplying(false);
    }
  };

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">carregando…</div>;
  }

  if (!report) {
    return (
      <div className="p-5 max-w-3xl">
        <Card className="p-5 text-[13px] text-zinc-300 space-y-3">
          <div className="font-medium text-zinc-100 text-[14px]">
            Nenhuma lista de atualizações recebida ainda
          </div>
          <div className="text-zinc-500 text-[12.5px]">
            O agent coleta a lista do cache local a cada hora. Após instalar/atualizar o agent,
            aguarde o primeiro ciclo (≤60s) ou clique em "Atualizar agora".
          </div>
          <div className="flex items-center gap-3">
            <Btn variant="primary" size="sm" onClick={() => void refresh()} disabled={refreshing}>
              <I.Refresh size={11} /> {refreshing ? 'atualizando…' : 'Atualizar agora'}
            </Btn>
            <Btn variant="ghost" size="sm" onClick={() => void load()}>
              recarregar
            </Btn>
          </div>
          {error && <div className="text-rose-300 font-mono text-[11.5px]">{error}</div>}
        </Card>
      </div>
    );
  }

  const securityCount = report.updates.filter((u) => u.security).length;
  const filtered = report.updates.filter((u) => {
    if (!filter.trim()) return true;
    const q = filter.toLowerCase();
    return (
      u.name.toLowerCase().includes(q) ||
      (u.repo ?? '').toLowerCase().includes(q) ||
      u.available.toLowerCase().includes(q)
    );
  });
  // Ordenação: security primeiro, depois alfabético por nome.
  const sorted = [...filtered].sort((a, b) => {
    if (a.security !== b.security) return a.security ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return (
    <div className="p-5 max-w-5xl space-y-4">
      <div className="flex items-baseline justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-[18px] font-medium tracking-tight">Atualizações pendentes</h2>
          <p className="text-[12px] text-zinc-500 mt-0.5 font-mono">
            {report.manager}
            {report.distro ? ` · ${report.distro}` : ''}
            {' · '}
            coletado {new Date(report.collectedAt).toLocaleString('pt-BR')}
            {report.lastRefreshedAt && (
              <>
                {' · '}refresh {new Date(report.lastRefreshedAt).toLocaleString('pt-BR')}
              </>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Btn variant="outline" size="sm" onClick={() => void refresh()} disabled={refreshing || applying}>
            <I.Refresh size={11} /> {refreshing ? 'Atualizando…' : 'Atualizar lista'}
          </Btn>
          {report.updates.length > 0 && (
            <Btn
              variant="primary"
              size="sm"
              onClick={() => {
                setApplyConfirmText('');
                setApplyOpen(true);
              }}
              disabled={refreshing || applying}
            >
              {applying ? 'Aplicando…' : `Aplicar ${report.updates.length} updates`}
            </Btn>
          )}
        </div>
      </div>

      {report.error && (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
          {report.error}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 max-w-md">
        <div className="rounded-md border hairline bg-white/[.02] px-3 py-2">
          <div className="text-[10.5px] uppercase tracking-wider text-zinc-400">pendentes</div>
          <div className="text-[22px] font-semibold tabnum mt-0.5 text-zinc-100">
            {report.updates.length}
          </div>
        </div>
        <div
          className={`rounded-md border px-3 py-2 ${
            securityCount > 0
              ? 'border-rose-500/30 bg-rose-500/10'
              : 'border-emerald-500/30 bg-emerald-500/10'
          }`}
        >
          <div className="text-[10.5px] uppercase tracking-wider text-zinc-400">segurança</div>
          <div
            className={`text-[22px] font-semibold tabnum mt-0.5 ${
              securityCount > 0 ? 'text-rose-200' : 'text-emerald-200'
            }`}
          >
            {securityCount}
          </div>
        </div>
      </div>

      {report.updates.length === 0 ? (
        <Card className="p-5 text-center text-zinc-300 text-[13px]">
          🎉 Tudo atualizado — nenhum pacote pendente.
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="px-4 h-11 flex items-center justify-between gap-3 border-b hairline">
            <div className="flex items-center gap-3">
              <h3 className="text-[14px] font-medium">Pacotes</h3>
              <Badge tone="neutral" mono>
                {filtered.length}
              </Badge>
            </div>
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="filtrar pacote/repo…"
              className="h-7 rounded-md border hairline bg-white/[.02] px-2.5 text-[12px] text-zinc-100 placeholder:text-zinc-500 ring-accent w-64"
            />
          </div>
          <div className="overflow-auto max-h-[640px] nice-scroll">
            <table className="w-full text-[12.5px]">
              <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015] sticky top-0">
                <tr>
                  <th className="text-left font-medium px-3 py-2 border-b hairline w-16"></th>
                  <th className="text-left font-medium px-3 py-2 border-b hairline">pacote</th>
                  <th className="text-left font-medium px-3 py-2 border-b hairline">atual</th>
                  <th className="text-left font-medium px-3 py-2 border-b hairline">disponível</th>
                  <th className="text-left font-medium px-3 py-2 border-b hairline">repo</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((u) => (
                  <PackageUpdateRow key={u.name} pkg={u} />
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <div className="text-[11px] text-zinc-500 font-mono">
        cache lido a cada 1h · refresh automático 1x/24h · "Atualizar agora" força refresh imediato
      </div>

      {error && (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
          {error}
        </div>
      )}

      {/* Modal de confirmação — exige digitar APLICAR pra ativar o botão. */}
      {applyOpen && !applying && !applyResult && (
        <Modal onClose={() => setApplyOpen(false)} title="Aplicar atualizações">
          <div className="space-y-3 text-[13px]">
            <p className="text-zinc-200">
              Vai instalar <strong>{report.updates.length}</strong> pacote
              {report.updates.length === 1 ? '' : 's'} pendente
              {report.updates.length === 1 ? '' : 's'} via{' '}
              <span className="font-mono">{report.manager}</span>. Pode demorar minutos.
            </p>
            <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-200">
              ⚠ Operação <strong>destrutiva</strong>. Pacotes podem reiniciar serviços
              (web, banco, mail). Faça em janela de manutenção quando possível.
            </div>
            <div>
              <label className="text-[11.5px] text-zinc-400 font-mono block mb-1">
                Digite <span className="text-zinc-200">APLICAR</span> pra confirmar:
              </label>
              <input
                type="text"
                value={applyConfirmText}
                onChange={(e) => setApplyConfirmText(e.target.value)}
                placeholder="APLICAR"
                className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent"
                autoFocus
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Btn variant="ghost" size="md" onClick={() => setApplyOpen(false)}>
                Cancelar
              </Btn>
              <Btn
                variant="primary"
                size="md"
                disabled={applyConfirmText.trim().toUpperCase() !== 'APLICAR'}
                onClick={() => {
                  setApplyOpen(false);
                  void applyUpdates();
                }}
              >
                Aplicar agora
              </Btn>
            </div>
          </div>
        </Modal>
      )}

      {/* Terminal ao vivo durante execução + resultado final.
          Mesmo componente; muda só o header e o footer pra refletir estado. */}
      {(applying || applyResult) && (
        <TerminalModal
          title={
            applying
              ? `Aplicando atualizações · ${report.manager}`
              : `${applyResult!.ok ? '✓' : '✗'} Concluído · ${applyResult!.manager} · exit ${applyResult!.exitCode}`
          }
          running={applying}
          tone={applying ? 'running' : applyResult!.ok ? 'ok' : 'fail'}
          log={applying ? applyLog : applyResult!.log}
          onClose={() => {
            if (applying) return; // não fecha enquanto roda
            setApplyResult(null);
          }}
        />
      )}
    </div>
  );
}

function PackageUpdateRow({ pkg }: { pkg: PackageUpdate }) {
  return (
    <tr className="border-b hairline last:border-b-0 hover:bg-white/[.02]">
      <td className="px-3 py-2">
        {pkg.security ? (
          <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded text-[10.5px] font-mono uppercase tracking-wider border border-rose-500/30 bg-rose-500/10 text-rose-200">
            sec
          </span>
        ) : (
          <span className="text-zinc-600">·</span>
        )}
      </td>
      <td className="px-3 py-2 font-mono text-zinc-100">{pkg.name}</td>
      <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-500 break-all">
        {pkg.current ?? '—'}
      </td>
      <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-300 break-all">{pkg.available}</td>
      <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-400">{pkg.repo ?? '—'}</td>
    </tr>
  );
}

function ServerAccountsTab({ snap }: { snap: NonNullable<ServerDTO['latestSnapshot']> }) {
  const [filter, setFilter] = useState('');
  const filtered = snap.accounts.filter((a) => {
    if (!filter.trim()) return true;
    const q = filter.toLowerCase();
    return a.user.toLowerCase().includes(q) || a.domain.toLowerCase().includes(q);
  });
  return (
    <Card className="overflow-hidden">
      <div className="px-4 h-11 flex items-center justify-between border-b hairline gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-[14px] font-medium">Contas neste servidor</h2>
          <Badge tone="neutral" mono>
            {snap.accounts.length}
          </Badge>
        </div>
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="filtrar usuário ou domínio…"
          className="h-7 rounded-md border hairline bg-white/[.02] px-2.5 text-[12px] text-zinc-100 placeholder:text-zinc-500 ring-accent w-72"
        />
      </div>
      <div className="overflow-auto max-h-[640px] nice-scroll">
        <table className="w-full text-[12.5px]">
          <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015] sticky top-0">
            <tr>
              {['Usuário', 'Domínio', 'IP', 'Plano', 'Tema', 'Iniciado', 'Disco', 'Banda', 'Status'].map((h) => (
                <th key={h} className="text-left font-medium px-3 py-2 border-b hairline whitespace-nowrap">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.map((a) => (
              <tr key={a.user} className="border-b hairline last:border-b-0 hover:bg-white/[.02]">
                <td className="px-3 py-1.5 font-mono text-zinc-100">{a.user}</td>
                <td className="px-3 py-1.5 font-mono text-zinc-300">{a.domain}</td>
                <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{a.ip ?? '—'}</td>
                <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{a.plan ?? '—'}</td>
                <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{a.theme ?? '—'}</td>
                <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-500">{a.startDate ?? '—'}</td>
                <td className="px-3 py-1.5 font-mono text-zinc-300 tabnum text-right">
                  {a.diskUsedMB > 1024 ? `${(a.diskUsedMB / 1024).toFixed(1)} GB` : `${a.diskUsedMB} MB`}
                </td>
                <td className="px-3 py-1.5 font-mono text-zinc-400 tabnum text-right">
                  {a.bandwidthMB > 1024 ? `${(a.bandwidthMB / 1024).toFixed(1)} GB` : `${a.bandwidthMB} MB`}
                </td>
                <td className="px-3 py-1.5">
                  {a.suspended ? (
                    <Badge tone="crit" mono>
                      suspensa
                    </Badge>
                  ) : (
                    <Badge tone="ok" mono>
                      ativa
                    </Badge>
                  )}
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={9} className="px-3 py-6 text-center text-zinc-500 text-[12.5px]">
                  nenhuma conta corresponde a "{filter}"
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function ServerServicesTab({ snap }: { snap: NonNullable<ServerDTO['latestSnapshot']> }) {
  const services = snap.services;
  const running = services.filter((s) => s.running);
  const installedNotRunning = services.filter((s) => s.installed && !s.running);
  const notInstalled = services.filter((s) => !s.installed);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-4">
        <Card className="p-3 text-center">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">Rodando</div>
          <div className="text-[26px] font-semibold tabnum text-emerald-400 mt-1">{running.length}</div>
        </Card>
        <Card className="p-3 text-center">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">Parados</div>
          <div
            className={`text-[26px] font-semibold tabnum mt-1 ${
              installedNotRunning.length > 0 ? 'text-amber-400' : 'text-zinc-200'
            }`}
          >
            {installedNotRunning.length}
          </div>
        </Card>
        <Card className="p-3 text-center">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">Não instalados</div>
          <div className="text-[26px] font-semibold tabnum text-zinc-400 mt-1">{notInstalled.length}</div>
        </Card>
      </div>
      <Card className="overflow-hidden">
        <table className="w-full text-[12.5px]">
          <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
            <tr>
              {['Serviço', 'Descrição', 'Rodando', 'Instalado', 'Monitorado', 'Habilitado'].map((h) => (
                <th key={h} className="text-left font-medium px-3 py-2 border-b hairline whitespace-nowrap">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {services.map((s) => (
              <tr key={s.name} className="border-b hairline last:border-b-0 hover:bg-white/[.02]">
                <td className="px-3 py-1.5 font-mono text-zinc-100">{s.name}</td>
                <td className="px-3 py-1.5 text-zinc-400 text-[12px]">{s.displayName ?? '—'}</td>
                <td className="px-3 py-1.5">
                  {s.running ? (
                    <Badge tone="ok" mono>
                      sim
                    </Badge>
                  ) : s.installed ? (
                    <Badge tone="warn" mono>
                      não
                    </Badge>
                  ) : (
                    <span className="text-zinc-600 font-mono">—</span>
                  )}
                </td>
                <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{s.installed ? 'sim' : 'não'}</td>
                <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{s.monitored ? 'sim' : 'não'}</td>
                <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{s.enabled ? 'sim' : 'não'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

function ServerIPsTab({ snap }: { snap: NonNullable<ServerDTO['latestSnapshot']> }) {
  return (
    <Card className="overflow-hidden">
      <table className="w-full text-[12.5px]">
        <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
          <tr>
            {['IP', 'IP Público', 'Interface', 'Netmask', 'Network', 'Principal', 'Dedicado', 'Usado', 'Ativo'].map(
              (h) => (
                <th key={h} className="text-left font-medium px-3 py-2 border-b hairline whitespace-nowrap">
                  {h}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {snap.ips.map((i) => (
            <tr key={i.ip} className="border-b hairline last:border-b-0 hover:bg-white/[.02]">
              <td className="px-3 py-1.5 font-mono text-zinc-100">{i.ip}</td>
              <td className="px-3 py-1.5 font-mono text-zinc-300">{i.publicIp ?? '—'}</td>
              <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{i.interface ?? '—'}</td>
              <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{i.netmask ?? '—'}</td>
              <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{i.network ?? '—'}</td>
              <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{i.isMain ? 'sim' : 'não'}</td>
              <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{i.isDedicated ? 'sim' : 'não'}</td>
              <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{i.used ? 'sim' : 'não'}</td>
              <td className="px-3 py-1.5">
                {i.active ? (
                  <Badge tone="ok" mono>
                    sim
                  </Badge>
                ) : (
                  <Badge tone="warn" mono>
                    não
                  </Badge>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

interface ChartCardDef {
  metric: HistoryMetric;
  title: string;
  unit: string;
  color: string;
  yMin?: number;
  yMax?: number;
  format?: (v: number) => string;
}

const CHART_CARDS: ChartCardDef[] = [
  { metric: 'cpuPct', title: 'CPU', unit: '%', color: '#10b981', yMin: 0, yMax: 100, format: (v) => v.toFixed(1) },
  { metric: 'ramPct', title: 'RAM', unit: '%', color: '#06b6d4', yMin: 0, yMax: 100, format: (v) => v.toFixed(1) },
  { metric: 'loadAvg1', title: 'Load 1m', unit: '', color: 'var(--accent)', format: (v) => v.toFixed(2) },
  { metric: 'pingLatencyMs', title: 'Ping', unit: 'ms', color: '#a3e635', yMin: 0, format: (v) => v.toFixed(1) },
  { metric: 'connCount', title: 'Conexões', unit: '', color: '#f59e0b', yMin: 0, format: (v) => v.toFixed(0) },
  { metric: 'diskUsedPct', title: 'Disco /', unit: '%', color: '#7c3aed', yMin: 0, yMax: 100, format: (v) => v.toFixed(1) },
];

const RANGE_PRESETS: Array<{ label: string; min: number }> = [
  { label: '15min', min: 15 },
  { label: '1h', min: 60 },
  { label: '6h', min: 360 },
  { label: '24h', min: 1440 },
  { label: '7d', min: 7 * 1440 },
];

// Module-level cache so navigating away from the Gráficos tab and back doesn't
// lose what we already fetched. Keyed by `${serverId}:${sinceMin}` — each
// (server, window) combo gets its own cache slot. Entries are refreshed on
// every interval tick, the cache only avoids the "blank → fade in" cycle on
// remount. State lives outside React on purpose: we want it to survive
// unmount of the chart tab.
const historyCache = new Map<string, HistoryResponse>();
const cacheKey = (serverId: number, sinceMin: number) => `${serverId}:${sinceMin}`;

function ServerChartsTab({ serverId }: { serverId: number }) {
  const [sinceMin, setSinceMin] = useState(60);
  // Initial state hydrated from the module-level cache so reopens are instant.
  const [history, setHistory] = useState<HistoryResponse | null>(() =>
    historyCache.get(cacheKey(serverId, sinceMin)) ?? null,
  );
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await api.getHistory(serverId, { sinceMin });
      historyCache.set(cacheKey(serverId, sinceMin), r);
      setHistory(r);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [serverId, sinceMin]);

  useEffect(() => {
    // Whenever the window changes, hydrate from cache for that combo
    // immediately (zero flicker), then fire the fetch in the background.
    const cached = historyCache.get(cacheKey(serverId, sinceMin)) ?? null;
    setHistory(cached);
    void load();
    const id = setInterval(load, 15_000);
    return () => clearInterval(id);
  }, [load, serverId, sinceMin]);

  const seriesByMetric = useMemo(() => {
    const map = new Map<HistoryMetric, HistorySeries>();
    if (history) for (const s of history.series) map.set(s.metric, s);
    return map;
  }, [history]);

  // First timestamp where any series has a non-null value — answers
  // "since when do we have data for this server?".
  const firstDataAt = useMemo(() => {
    if (!history) return null;
    let firstMs: number | null = null;
    for (const s of history.series) {
      for (const p of s.points) {
        if (p.v != null) {
          const t = new Date(p.t).getTime();
          if (firstMs == null || t < firstMs) firstMs = t;
          break;
        }
      }
    }
    return firstMs;
  }, [history]);

  const totalValid = useMemo(() => {
    if (!history) return 0;
    let n = 0;
    for (const s of history.series) for (const p of s.points) if (p.v != null) n++;
    return n;
  }, [history]);

  return (
    <div className="space-y-4">
      <Card className="p-3 flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[11px] uppercase tracking-wider text-zinc-500">Janela</span>
          <div className="inline-flex rounded-md border hairline overflow-hidden">
            {RANGE_PRESETS.map((r) => (
              <button
                key={r.label}
                type="button"
                onClick={() => setSinceMin(r.min)}
                className={`px-3 h-7 text-[12px] font-mono transition-colors ${
                  sinceMin === r.min
                    ? 'bg-[color:var(--accent)] text-zinc-950'
                    : 'text-zinc-400 hover:bg-white/[.04]'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
        <div className="text-[11px] font-mono text-zinc-500 text-right">
          {history && (
            <>
              {firstDataAt && (
                <div>
                  histórico desde{' '}
                  <span className="text-zinc-300">
                    {new Date(firstDataAt).toLocaleString('pt-BR', {
                      day: '2-digit',
                      month: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              )}
              <div>
                bucket {history.bucketSec}s · {history.series[0]?.points.length ?? 0} buckets
                {totalValid > 0 && <> · {totalValid} medições</>}
              </div>
            </>
          )}
        </div>
      </Card>

      {/* Soft hint when the window is much bigger than what we have data for */}
      {history && firstDataAt && (() => {
        const windowMs = sinceMin * 60_000;
        const dataMs = Date.now() - firstDataAt;
        if (dataMs >= windowMs * 0.5) return null; // window is fine
        return (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-200 inline-flex items-center gap-2 font-mono">
            ⏳ ainda há pouco histórico nessa janela ({Math.round(dataMs / 60_000)}min de dados em
            uma janela de {sinceMin}min). Use uma janela menor pra ver com mais densidade ou aguarde mais
            heartbeats.
          </div>
        );
      })()}

      {error && (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {CHART_CARDS.map((card) => {
          const series = seriesByMetric.get(card.metric);
          const cur = series?.current ?? null;
          return (
            <Card key={card.metric} className="p-4">
              <div className="flex items-baseline justify-between mb-2">
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-zinc-500">{card.title}</div>
                  <div className="font-mono text-[22px] tabnum text-zinc-100 mt-0.5">
                    {cur != null ? (card.format ? card.format(cur) : cur.toFixed(1)) : '—'}
                    <span className="text-[12px] text-zinc-500 ml-1">{card.unit}</span>
                  </div>
                </div>
                {series && series.min != null && series.max != null && (
                  <div className="text-[10.5px] font-mono text-zinc-500 text-right leading-tight">
                    min {(card.format ? card.format(series.min) : series.min.toFixed(1))}{card.unit}
                    <br />
                    max {(card.format ? card.format(series.max) : series.max.toFixed(1))}{card.unit}
                  </div>
                )}
              </div>
              {!history && !series ? (
                <div className="h-[100px] grid place-items-center text-zinc-600 text-[11px] font-mono">
                  carregando…
                </div>
              ) : (
                <LineChart
                  points={series?.points ?? []}
                  width={320}
                  height={100}
                  color={card.color}
                  yMin={card.yMin}
                  yMax={card.yMax}
                  unit={card.unit}
                  formatValue={card.format}
                />
              )}
            </Card>
          );
        })}
      </div>

      <Card className="p-3 text-[11px] text-zinc-500 font-mono leading-relaxed">
        <strong className="text-zinc-300">Sobre os dados:</strong> CPU%, RAM%, ping, conn count, disco / vêm do agent
        (heartbeat 60s). Load 1m pode vir tanto do agent quanto do WHM API. Lacunas no gráfico = agent offline ou WHM
        com erro no momento. Buckets agregam por média.
      </Card>
    </div>
  );
}

function ServerSSLTab({ snap }: { snap: NonNullable<ServerDTO['latestSnapshot']> }) {
  const sorted = [...snap.certs].sort((a, b) => {
    const aD = a.daysToExpire ?? 99999;
    const bD = b.daysToExpire ?? 99999;
    return aD - bD;
  });
  const expired = sorted.filter((c) => c.daysToExpire != null && c.daysToExpire < 0).length;
  const expiringSoon = sorted.filter((c) => c.daysToExpire != null && c.daysToExpire >= 0 && c.daysToExpire < 30).length;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-4">
        <Card className="p-3 text-center">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">Total</div>
          <div className="text-[26px] font-semibold tabnum text-zinc-100 mt-1">{snap.certs.length}</div>
        </Card>
        <Card className="p-3 text-center">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">Vencidos</div>
          <div className={`text-[26px] font-semibold tabnum mt-1 ${expired > 0 ? 'text-rose-400' : 'text-zinc-200'}`}>
            {expired}
          </div>
        </Card>
        <Card className="p-3 text-center">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">Vencem em 30d</div>
          <div className={`text-[26px] font-semibold tabnum mt-1 ${expiringSoon > 0 ? 'text-amber-400' : 'text-zinc-200'}`}>
            {expiringSoon}
          </div>
        </Card>
      </div>
      <Card className="overflow-hidden">
        <table className="w-full text-[12.5px]">
          <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
            <tr>
              {['Domínio', 'Conta', 'Issuer', 'Expira', 'Status'].map((h) => (
                <th key={h} className="text-left font-medium px-3 py-2 border-b hairline">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.map((c, i) => {
              const days = c.daysToExpire;
              const tone = days != null && days < 0 ? 'text-rose-400' : days != null && days < 30 ? 'text-amber-400' : 'text-emerald-400';
              return (
                <tr key={`${c.domain}-${i}`} className="border-b hairline last:border-b-0 hover:bg-white/[.02]">
                  <td className="px-3 py-1.5 font-mono text-zinc-100">
                    {c.isWildcard && <Badge tone="accent" mono>wild</Badge>} {c.domain}
                  </td>
                  <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{c.user ?? '—'}</td>
                  <td className="px-3 py-1.5 text-[11.5px] text-zinc-400">{c.issuer || '—'}</td>
                  <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">
                    {c.expiresAt ? new Date(c.expiresAt).toLocaleDateString('pt-BR') : '—'}
                  </td>
                  <td className={`px-3 py-1.5 font-mono tabnum ${tone}`}>
                    {days == null ? '—' : days < 0 ? `vencido ${-days}d` : `${days}d`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

function ServerDnsTab({ snap }: { snap: NonNullable<ServerDTO['latestSnapshot']> }) {
  const [filter, setFilter] = useState('');
  const filtered = snap.dnsZones.filter((z) => z.domain.toLowerCase().includes(filter.toLowerCase()));
  return (
    <Card className="overflow-hidden">
      <div className="px-4 h-11 flex items-center justify-between border-b hairline gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-[14px] font-medium">Zonas DNS</h2>
          <Badge tone="neutral" mono>{snap.dnsZones.length}</Badge>
        </div>
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="filtrar domínio…"
          className="h-7 rounded-md border hairline bg-white/[.02] px-2.5 text-[12px] text-zinc-100 placeholder:text-zinc-500 ring-accent w-72"
        />
      </div>
      <div className="overflow-auto max-h-[640px] nice-scroll">
        <table className="w-full text-[12.5px]">
          <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015] sticky top-0">
            <tr>
              <th className="text-left font-medium px-3 py-2 border-b hairline">Domínio</th>
              <th className="text-left font-medium px-3 py-2 border-b hairline">Serial</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((z) => (
              <tr key={z.domain} className="border-b hairline last:border-b-0 hover:bg-white/[.02]">
                <td className="px-3 py-1.5 font-mono text-zinc-200">{z.domain}</td>
                <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-500">{z.serial ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function ServerPHPTab({ snap }: { snap: NonNullable<ServerDTO['latestSnapshot']> }) {
  return (
    <Card className="overflow-hidden">
      <div className="px-4 h-11 flex items-center justify-between border-b hairline">
        <div className="flex items-center gap-3">
          <h2 className="text-[14px] font-medium">Versões PHP instaladas</h2>
          <Badge tone="neutral" mono>
            {snap.phpVersions.length}
          </Badge>
        </div>
      </div>
      <table className="w-full text-[12.5px]">
        <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
          <tr>
            {['Versão', 'Handler atual', 'Handlers disponíveis'].map((h) => (
              <th key={h} className="text-left font-medium px-3 py-2 border-b hairline">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {snap.phpVersions.map((p) => (
            <tr key={p.version} className="border-b hairline last:border-b-0 hover:bg-white/[.02]">
              <td className="px-3 py-1.5 font-mono text-zinc-100">{p.version}</td>
              <td className="px-3 py-1.5 font-mono text-zinc-300">{p.handler ?? '—'}</td>
              <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">
                {p.availableHandlers.length > 0 ? p.availableHandlers.join(', ') : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function BackupDrawer({ s, onClose }: { s: Server; onClose: () => void }) {
  const data = BACKUP_HISTORY;
  const max = Math.max(...data.map((d) => d.size));
  return (
    <div className="fixed inset-0 z-40 flex justify-end" role="dialog" aria-modal="true">
      <button
        type="button"
        className="absolute inset-0 bg-black/50 backdrop-blur-sm"
        onClick={onClose}
        aria-label="Fechar"
      />
      <div className="relative w-full max-w-[520px] h-full surface-1 border-l hairline overflow-auto nice-scroll">
        <div className="sticky top-0 z-10 flex items-center justify-between px-4 h-12 border-b hairline surface-1">
          <div className="flex items-center gap-2">
            <I.CloudUp size={14} className="text-zinc-400" />
            <span className="font-mono text-[13px]">{s.short}</span>
            <Badge tone={s.backup.ok ? 'ok' : 'crit'}>{s.backup.ok ? 'ok' : 'falha'}</Badge>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 grid place-items-center rounded hover:bg-white/[.05]"
            aria-label="Fechar"
          >
            <I.X size={14} />
          </button>
        </div>
        <div className="p-5 space-y-5">
          <div className="grid grid-cols-2 gap-3 text-[12px] font-mono">
            <Row k="último" v={<span className="text-zinc-200">{s.backup.at}</span>} />
            <Row k="tamanho" v={<span className="text-zinc-200">{s.backup.size}</span>} />
            <Row k="destino" v={<span className="text-zinc-200 truncate">{s.backup.dest}</span>} />
            <Row
              k="object lock"
              v={s.backup.lock ? <Badge tone="ok">on</Badge> : <Badge tone="warn">off</Badge>}
            />
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-2">
              Tamanho · últimas 30 execuções
            </div>
            <div className="border hairline rounded-md p-3">
              <svg
                viewBox={`0 0 ${data.length * 16} 90`}
                className="w-full block"
                preserveAspectRatio="none"
                height="90"
              >
                {data.map((d, i) => {
                  const h = (d.size / max) * 70 + 4;
                  return (
                    <rect
                      key={`${d.date}-${i}`}
                      x={i * 16 + 2}
                      y={86 - h}
                      width={12}
                      height={h}
                      rx="2"
                      fill={d.ok ? 'var(--accent)' : '#f43f5e'}
                      opacity={d.ok ? 0.85 : 1}
                    />
                  );
                })}
              </svg>
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-2">Histórico</div>
            <div className="border hairline rounded-md divide-y divide-white/[.05] font-mono text-[12px]">
              {data.slice(0, 12).map((d, i) => (
                <div
                  key={`${d.date}-${i}`}
                  className="grid grid-cols-[60px_1fr_60px_60px] items-center px-3 py-1.5"
                >
                  <span className="text-zinc-500">{d.date}</span>
                  <span>
                    <Badge tone={d.ok ? 'ok' : 'crit'}>{d.ok ? 'ok' : 'falha'}</Badge>
                  </span>
                  <span className="tabnum text-zinc-300 text-right">{d.size} GB</span>
                  <span className="tabnum text-zinc-500 text-right">{d.dur}s</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function BackupsScreen() {
  const [open, setOpen] = useState<Server | null>(null);
  return (
    <div className="p-5 space-y-4 relative">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-[22px] font-medium tracking-tight">Backups</h1>
          <p className="text-[13px] text-zinc-500 mt-0.5">cross-server · 23 servidores · janela 02:00 BRT</p>
        </div>
        <Btn variant="primary" size="md">
          <I.Zap size={13} /> Disparar agora
        </Btn>
      </div>

      <Card className="p-3 flex flex-wrap gap-2 items-center">
        {(
          [
            ['Servidor', 'todos'],
            ['Status', 'todos'],
            ['Destino', 'todos'],
            ['Período', 'últimas 24h'],
          ] as const
        ).map(([k, v]) => (
          <button
            key={k}
            type="button"
            className="h-8 px-2.5 rounded-md border hairline bg-white/[.02] hover:bg-white/[.05] text-[12px] flex items-center gap-2"
          >
            <span className="text-zinc-500">{k}</span>
            <span className="text-zinc-200">{v}</span>
            <I.ChevronD size={11} className="text-zinc-500" />
          </button>
        ))}
        <span className="ml-auto text-[12px] font-mono text-zinc-500">
          {SERVERS.filter((s) => s.backup.ok).length}/{SERVERS.length} sucesso
        </span>
      </Card>

      <Card className="p-4">
        <div className="flex items-baseline justify-between mb-3">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">Mapa de calor · 7 dias</div>
          <div className="flex gap-2 text-[11px] font-mono text-zinc-500">
            {(
              [
                ['ok', '#10b981'],
                ['late', '#06b6d4'],
                ['partial', '#f59e0b'],
                ['fail', '#f43f5e'],
              ] as const
            ).map(([k, c]) => (
              <span key={k} className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm" style={{ background: c }} />
                {k}
              </span>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto">
          <div className="grid gap-1" style={{ gridTemplateColumns: '160px repeat(7, 1fr)', minWidth: 600 }}>
            <div />
            {['qui', 'sex', 'sáb', 'dom', 'seg', 'ter', 'qua'].map((d) => (
              <div key={d} className="text-[10px] font-mono text-zinc-500 text-center">
                {d}
              </div>
            ))}
            {SERVERS.slice(0, 12).map((s, i) => {
              const heat = BACKUP_HEATMAP[i] ?? [];
              return (
                <Fragment key={s.id}>
                  <div className="text-[11px] font-mono text-zinc-400 truncate pr-2 leading-6">{s.short}</div>
                  {heat.map((cell, j) => {
                    const c: Record<typeof cell, string> = {
                      ok: '#10b981',
                      partial: '#f59e0b',
                      fail: '#f43f5e',
                      late: '#06b6d4',
                    };
                    return (
                      <div
                        key={`${s.id}-${j}`}
                        className="h-6 rounded"
                        style={{ background: c[cell], opacity: cell === 'ok' ? 0.55 : 0.85 }}
                        title={cell}
                      />
                    );
                  })}
                </Fragment>
              );
            })}
          </div>
        </div>
      </Card>

      <Card className="overflow-hidden">
        <table className="w-full text-[13px]">
          <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
            <tr>
              {['Servidor', 'Última', 'Status', 'Destino', 'Tamanho', 'Retention', 'Object Lock', 'Próxima', 'Ações'].map(
                (h) => (
                  <th key={h} className="text-left font-medium px-3 py-2.5 border-b hairline">
                    {h}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {SERVERS.slice(0, 12).map((s) => (
              <tr
                key={s.id}
                onClick={() => setOpen(s)}
                className={`border-b hairline last:border-b-0 cursor-pointer ${
                  !s.backup.ok ? 'bg-rose-500/[.03]' : ''
                }`}
              >
                <td className="px-3 py-2 font-mono text-zinc-200">{s.short}</td>
                <td className="px-3 py-2 font-mono text-[12px] text-zinc-400">{s.backup.at}</td>
                <td className="px-3 py-2">
                  <Badge tone={s.backup.ok ? 'ok' : 'crit'}>{s.backup.ok ? 'sucesso' : 'falhou'}</Badge>
                </td>
                <td className="px-3 py-2 font-mono text-[12px] text-zinc-400 truncate max-w-[180px]">
                  {s.backup.dest}
                </td>
                <td className="px-3 py-2 font-mono text-zinc-300 tabnum">{s.backup.size}</td>
                <td className="px-3 py-2 text-[12px] text-zinc-400">14d/8s/6m</td>
                <td className="px-3 py-2">
                  {s.backup.lock ? <Badge tone="ok">on</Badge> : <Badge tone="warn">off</Badge>}
                </td>
                <td className="px-3 py-2 font-mono text-[12px] text-zinc-400">02:00</td>
                <td className="px-3 py-2">
                  <Btn variant="ghost" size="sm">
                    Ver histórico
                  </Btn>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {open && <BackupDrawer s={open} onClose={() => setOpen(null)} />}
    </div>
  );
}


function Field({
  label,
  v,
  onChange,
  mono = false,
}: {
  label: string;
  v: string;
  onChange?: (v: string) => void;
  mono?: boolean;
}) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">{label}</div>
      <input
        value={v}
        onChange={(e) => onChange?.(e.target.value)}
        className={`w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] text-zinc-100 ring-accent ${mono ? 'font-mono' : ''}`}
      />
    </div>
  );
}

function AddServerScreen({ onDone }: { onDone: () => void }) {
  const [label, setLabel] = useState('');
  const [hostname, setHostname] = useState('');
  const [group, setGroup] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{
    id: number;
    hostname: string;
    agentToken: string;
  } | null>(null);

  const submit = async () => {
    setError(null);
    if (!label.trim() || !hostname.trim()) {
      setError('preencha rótulo e hostname');
      return;
    }
    setSubmitting(true);
    try {
      const c = await api.createServer({
        label: label.trim(),
        hostname: hostname.trim(),
        group: group.trim() || null,
      });
      setCreated({ id: c.id, hostname: c.hostname, agentToken: c.agentToken });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (created) {
    const installCmd = agentInstallCommand(created.agentToken);
    return (
      <div className="p-5 max-w-3xl mx-auto w-full space-y-4">
        <div>
          <h1 className="text-[22px] font-medium tracking-tight">Servidor cadastrado ✓</h1>
          <p className="text-[13px] text-zinc-500 mt-0.5">
            Próximo passo: <span className="text-zinc-200">instalar o agent</span> no servidor pra ele começar a
            mandar métricas (OS, processos, RAM, disco, rede). Se ele tiver cPanel/Plesk/DirectAdmin instalado,
            o agent detecta e o sCenter te pede o token do painel depois.
          </p>
        </div>
        <Card className="p-5 space-y-4">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-2">
              Comando de instalação · rode como root via SSH em {created.hostname}
            </div>
            <div className="rounded-md border hairline bg-[#070709] overflow-hidden">
              <div className="flex items-center justify-between h-9 px-3 border-b hairline bg-white/[.02]">
                <span className="font-mono text-[11px] text-zinc-500">root@{created.hostname}</span>
                <button
                  type="button"
                  onClick={() => void navigator.clipboard.writeText(installCmd)}
                  className="text-[11px] text-zinc-400 hover:text-[color:var(--accent)] inline-flex items-center gap-1"
                >
                  <I.Copy size={11} /> copiar
                </button>
              </div>
              <pre className="px-4 py-4 font-mono text-[12px] text-zinc-200 overflow-x-auto whitespace-pre-wrap break-all">
                <span className="text-[color:var(--accent)]">$</span> {installCmd}
              </pre>
            </div>
            <p className="text-[11.5px] text-zinc-500 mt-2 leading-relaxed">
              <strong className="text-zinc-300">pode pegar o comando depois</strong> — fica disponível em qualquer
              hora abrindo o servidor na lista.
            </p>
          </div>
          <div className="flex justify-end items-center pt-4 border-t hairline">
            <Btn variant="primary" size="md" onClick={onDone}>
              Ver servidor <I.ArrowR size={13} />
            </Btn>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-5 space-y-4 max-w-2xl mx-auto w-full">
      <div>
        <h1 className="text-[22px] font-medium tracking-tight">Adicionar servidor</h1>
        <p className="text-[13px] text-zinc-500 mt-0.5">
          qualquer servidor Linux. Se tiver cPanel/Plesk/DirectAdmin, o agent detecta e o sCenter pede o token
          do painel depois.
        </p>
      </div>

      <Card className="p-6 space-y-5">
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="rótulo" v={label} onChange={setLabel} />
          <Field label="grupo / cliente (opcional)" v={group} onChange={setGroup} />
          <div className="sm:col-span-2">
            <Field label="hostname ou IP" v={hostname} onChange={setHostname} mono />
            <p className="text-[11px] text-zinc-500 font-mono mt-1">
              ex: <span className="text-zinc-300">srv-prod-01.cliente.com.br</span> ou{' '}
              <span className="text-zinc-300">203.0.113.42</span>
            </p>
          </div>
        </div>

        {error && (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
            {error}
          </div>
        )}

        <div className="flex justify-between items-center pt-2 border-t hairline">
          <Btn variant="ghost" size="md" onClick={onDone} disabled={submitting}>
            Cancelar
          </Btn>
          <Btn variant="primary" size="md" onClick={() => void submit()} disabled={submitting}>
            {submitting ? 'Cadastrando…' : 'Próximo: instalar agent'} <I.ArrowR size={13} />
          </Btn>
        </div>

        <p className="text-[11.5px] text-zinc-500 font-mono leading-relaxed">
          O servidor é cadastrado e na próxima tela você recebe o comando pra instalar o agent.
          Token de painel (WHM/Plesk) vc adiciona depois — não precisa ter nada disso pra começar.
        </p>
      </Card>
    </div>
  );
}

function StubScreen({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="p-5">
      <h1 className="text-[22px] font-medium tracking-tight">{title}</h1>
      <p className="text-[13px] text-zinc-500 mt-1">{hint}</p>
      <Card className="mt-6 p-12 text-center">
        <div className="display text-[28px] text-zinc-200">Em breve</div>
        <p className="text-[13px] text-zinc-500 mt-2">esta tela ainda não está nesta demo · use o menu lateral</p>
      </Card>
    </div>
  );
}

function ChangePasswordCard() {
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
      setError('preencha todos os campos');
      return;
    }
    if (next.length < 8) {
      setError('a nova senha precisa ter pelo menos 8 caracteres');
      return;
    }
    if (next !== confirm) {
      setError('a nova senha e a confirmação não batem');
      return;
    }
    if (next === current) {
      setError('a nova senha precisa ser diferente da atual');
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
      <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-3">Trocar senha</div>
      <form onSubmit={submit} className="space-y-3">
        <div>
          <div className="text-[10.5px] uppercase tracking-wider text-zinc-500 mb-1">senha atual</div>
          <input
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent"
          />
        </div>
        <div>
          <div className="text-[10.5px] uppercase tracking-wider text-zinc-500 mb-1">nova senha</div>
          <input
            type="password"
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent"
          />
          <div className="text-[10.5px] text-zinc-500 mt-1 font-mono">mínimo 8 caracteres</div>
        </div>
        <div>
          <div className="text-[10.5px] uppercase tracking-wider text-zinc-500 mb-1">confirmar nova senha</div>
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
            ✓ senha alterada · saindo da sessão e voltando pro login…
          </div>
        )}

        <div className="pt-1 flex justify-end">
          <Btn type="submit" variant="primary" size="md" disabled={submitting} onClick={() => undefined}>
            {submitting ? 'Trocando…' : 'Trocar senha'}
          </Btn>
        </div>
      </form>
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
          <Btn variant="ghost" size="md" onClick={() => void test()} disabled={testing || saving}>
            {testing ? 'Testando…' : 'Testar conexão'}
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

function SettingsScreen({
  prefs,
  setPref,
  resetPrefs,
}: {
  prefs: UserPreferences;
  setPref: <K extends keyof UserPreferences>(k: K, v: UserPreferences[K]) => void;
  resetPrefs: () => void;
}) {
  const fontNames = Object.keys(FONT_PRESETS);
  return (
    <div className="p-5 max-w-3xl mx-auto w-full space-y-4">
      <div>
        <h1 className="text-[22px] font-medium tracking-tight">Configurações</h1>
        <p className="text-[13px] text-zinc-500 mt-0.5">
          conta e preferências de aparência · sincronizadas com o servidor
        </p>
      </div>

      <ChangePasswordCard />

      <Card className="p-5 space-y-5">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-2">Tema</div>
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
              <I.Moon size={14} /> Escuro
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
              <I.Sun size={14} /> Claro
            </button>
          </div>
        </div>

        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-2">Cor de destaque</div>
          <div className="grid grid-cols-5 gap-2">
            {ACCENT_PRESETS.map((a) => {
              const selected = prefs.accent === a.hex;
              return (
                <button
                  key={a.hex}
                  type="button"
                  onClick={() => setPref('accent', a.hex)}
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
                  <span className="absolute -bottom-5 left-0 right-0 text-[10.5px] text-zinc-400 text-center">
                    {a.name}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="pt-5">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-2">Fonte de título</div>
          <div className="grid sm:grid-cols-3 gap-2">
            {fontNames.map((name) => {
              const selected = prefs.displayFont === name;
              const preset = FONT_PRESETS[name]!;
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => setPref('displayFont', name)}
                  className={`text-left rounded-md border p-3 transition-colors ${
                    selected
                      ? 'border-[color:var(--accent)]/50 bg-[color:var(--accent-soft)]'
                      : 'hairline hover:bg-white/[.025]'
                  }`}
                >
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">{name}</div>
                  <div
                    className="mt-1 text-zinc-100"
                    style={{
                      fontFamily: preset.stack,
                      fontWeight: preset.weight,
                      letterSpacing: preset.tracking,
                      lineHeight: 1,
                      fontSize: 22,
                    }}
                  >
                    sCenter
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="pt-3 flex justify-between items-center border-t hairline">
          <span className="text-[11.5px] text-zinc-500 font-mono">
            armazenado em <span className="text-zinc-300">localStorage</span> · key{' '}
            <span className="text-zinc-300">scenter:preferences:v1</span>
          </span>
          <Btn variant="ghost" size="sm" onClick={resetPrefs}>
            <I.Refresh size={12} /> Restaurar padrão
          </Btn>
        </div>
      </Card>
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
  const [section, setSection] = useState<DashboardSection>('home');
  const [openServerId, setOpenServerId] = useState<number | null>(null);
  const { servers, error: serversError, reload, liveConnected } = useServers();

  const handleOpenServer = (dto: ServerDTO) => {
    setOpenServerId(dto.id);
    setSection('detail');
  };
  const handleBackServers = () => {
    setOpenServerId(null);
    setSection('servers');
  };
  const handleAddDone = async () => {
    await reload();
    setSection('home');
  };
  const openDto = openServerId != null ? servers.find((s) => s.id === openServerId) ?? null : null;

  const sidebarSection: DashboardSection =
    section === 'detail' ? 'servers' : section === 'add' ? 'servers' : section;

  return (
    <div className="h-screen flex bg-[#09090b]">
      <Sidebar
        section={sidebarSection}
        setSection={(s) => {
          setSection(s);
          setOpenServerId(null);
        }}
        collapsed={collapsed}
        setCollapsed={setCollapsed}
        onLanding={onLanding}
      />
      <div className="flex-1 flex flex-col min-w-0">
        <TopBar theme={theme} setTheme={setTheme} onLanding={onLanding} liveConnected={liveConnected} />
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
            />
          )}
          {section === 'servers' && (
            <ServersScreen
              servers={servers}
              onOpenServer={handleOpenServer}
              onSection={setSection}
              reload={reload}
            />
          )}
          {section === 'detail' && <ServerDetail dto={openDto} onBack={handleBackServers} reload={reload} />}
          {section === 'backups' && <BackupsScreen />}
          {section === 'add' && <AddServerScreen onDone={() => void handleAddDone()} />}
          {section === 'accounts' && (
            <StubScreen title="Contas" hint="visão consolidada de todas as contas em todos os servidores" />
          )}
          {section === 'certs' && <StubScreen title="Certificados" hint="SSL/TLS · 7 expirando em 30 dias" />}
          {section === 'alerts' && <StubScreen title="Alertas" hint="4 ativos · 1 crítico" />}
          {section === 'inv' && <StubScreen title="Inventário" hint="catálogo de versões, pacotes e CVEs" />}
          {section === 'settings' && (
            <SettingsScreen prefs={prefs} setPref={setPref} resetPrefs={resetPrefs} />
          )}
          {section === 'admin-ai' && <AISettingsScreen />}
        </main>
      </div>
    </div>
  );
}
