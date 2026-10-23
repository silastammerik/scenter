/**
 * Tela inicial do dashboard — KPIs no topo (total, saudáveis, backups,
 * CVEs pendentes), tabela compacta de servidores, painel de segurança,
 * card de backups e feed de atividade recente.
 *
 * Foi extraída do `pages/Dashboard.tsx` (ver Slice 4 da decomposição).
 * Toda a lógica é o que estava no body da função inline — apenas
 * promovida a feature module pra reuso e legibilidade.
 */

import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { AlertDTO, ServerDTO } from '@repo/types';
import { I } from '@/components/icons';
import { Badge, Btn, Card, StatusDot } from '@/components/ui';
import { formatAge, useAlerts, useFindingsSummary, useNowTick } from '@/hooks/useServers';
import { MONITORING_RULE_IDS } from '@repo/types';
import { dtoToDisplay } from '@/lib/displayServer';
import { pickMainFs } from '@/lib/filesystems';
import { api } from '@/lib/api';
import { FeatureGate } from '@/components/FeatureGate';
import { BackupStatusPanel } from '@/components/BackupStatusPanel';
import { KpiCard } from '@/features/home/KpiCard';
import { UtilBar } from '@/features/home/UtilBar';
import { SecurityOverviewPanel } from '@/features/home/SecurityOverviewPanel';
import { RecentActivityFeed } from '@/features/home/RecentActivityFeed';
import type { DashboardSection } from '@/pages/Dashboard';

/** Dispensa do banner de convite de deploy — leve, por navegador. */
const DEPLOY_INVITE_DISMISS_KEY = 'scenter.deployInviteBannerDismissed';

export function HomeScreen({
  servers,
  onOpenServer,
  onSection,
  reload,
  vulnSeverities,
}: {
  servers: ServerDTO[];
  onOpenServer: (dto: ServerDTO) => void;
  onSection: (s: DashboardSection) => void;
  reload: () => Promise<void>;
  vulnSeverities: ('critical' | 'high' | 'medium' | 'low')[];
}) {
  const { t } = useTranslation('dashboard');
  const now = useNowTick();
  const totalServers = servers.length;
  const healthy = servers.filter((s) => !s.lastError && s.latestSnapshot).length;
  const errors = servers.filter((s) => !!s.lastError).length;
  // Offline (agent instalado sem heartbeat) sempre no topo do card — sort
  // estável, então a ordem original é preservada entre os não-offline.
  const sortedServers = [...servers].sort(
    (a, b) =>
      (a.agent.installed && !a.agent.online ? 0 : 1) -
      (b.agent.installed && !b.agent.online ? 0 : 1),
  );
  const lastCheckedMs = servers.reduce<number | null>((latest, s) => {
    if (!s.lastCheckedAt) return latest;
    const ts = new Date(s.lastCheckedAt).getTime();
    return latest == null || ts > latest ? ts : latest;
  }, null);
  const ageLabel = formatAge(lastCheckedMs, now);

  // Convite de deploy (CRM): enquanto nenhum servidor tem agente instalado,
  // um banner na Home reforça o convite — dispensável (localStorage) e
  // independente do opt-out de e-mail.
  const hasDeploy = servers.some((s) => s.agent.installed);
  const [inviteDismissed, setInviteDismissed] = useState(() => {
    try {
      return localStorage.getItem(DEPLOY_INVITE_DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });
  const showDeployInvite = !hasDeploy && !inviteDismissed;
  const dismissDeployInvite = () => {
    setInviteDismissed(true);
    try {
      localStorage.setItem(DEPLOY_INVITE_DISMISS_KEY, '1');
    } catch {
      /* storage indisponível — tudo bem, só não persiste a dispensa */
    }
  };

  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((tk) => tk + 1), 3000);
    return () => clearInterval(id);
  }, []);

  // Histórico REAL de CVEs pendentes — 24 buckets horários, filtrado
  // pelas severidades que o user escolheu monitorar (mesmo critério
  // do número grande). Refresh por hora; é volume baixo de dados,
  // não vale assinar SSE específico.
  const [cveHistory, setCveHistory] = useState<number[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    const fetchHistory = () => {
      api
        .findingsHistory({ hours: 24, severities: vulnSeverities })
        .then((r) => {
          if (cancelled) return;
          setCveHistory(r.points.map((p) => p.openCount));
        })
        .catch(() => {
          if (!cancelled) setCveHistory(null);
        });
    };
    fetchHistory();
    const id = setInterval(fetchHistory, 60 * 60_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [vulnSeverities]);

  // Alertas pro mini-row colorido na tabela de servidores
  const { alerts } = useAlerts();
  // Resumo de CVEs pendentes pro KPI da home (substitui o card mockado
  // de "certs em 30 dias"). Atualiza via SSE quando snapshot chega.
  const { summary: findings } = useFindingsSummary();
  const alertsByServer = useMemo(() => {
    const m = new Map<string, AlertDTO[]>();
    for (const a of alerts) {
      const arr = m.get(a.serverId) ?? [];
      arr.push(a);
      m.set(a.serverId, arr);
    }
    return m;
  }, [alerts]);

  return (
    <div className="grid grid-cols-12 gap-4 p-5 nice-scroll">
      <div className="col-span-12 flex items-end justify-between">
        <div>
          <h1 className="text-[22px] font-medium tracking-tight">{t('home.title')}</h1>
          <p className="text-[13px] text-zinc-500 mt-0.5 inline-flex items-center gap-1.5">
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 pulse-ok" />
            <span>
              {t('home.servers_count', { count: totalServers })} ·{' '}
              {lastCheckedMs == null
                ? t('home.summary_first_collection')
                : t('home.summary_last_collection', { age: ageLabel })}
            </span>
          </p>
        </div>
        <div className="flex gap-2">
          <Btn variant="outline" size="md" onClick={() => void reload()}>
            <I.Refresh size={13} /> {t('home.refresh')}
          </Btn>
          <Btn variant="primary" size="md" onClick={() => onSection('add')}>
            <I.Plus size={13} /> {t('home.add_server')}
          </Btn>
        </div>
      </div>

      {showDeployInvite && (
        <div className="col-span-12">
          <div className="relative flex items-start gap-3 rounded-lg border border-[color:var(--accent)]/30 bg-[color:var(--accent)]/[.06] px-4 py-3.5">
            <div className="mt-0.5 shrink-0 text-[color:var(--accent)]">
              <I.Server size={16} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[13.5px] font-medium text-zinc-100">
                {t('home.deploy_invite.title')}
              </div>
              <p className="mt-0.5 text-[12.5px] text-zinc-400">{t('home.deploy_invite.body')}</p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Btn variant="primary" size="sm" onClick={() => onSection('add')}>
                <I.Plus size={12} /> {t('home.deploy_invite.cta')}
              </Btn>
              <button
                type="button"
                onClick={dismissDeployInvite}
                aria-label={t('home.deploy_invite.dismiss')}
                title={t('home.deploy_invite.dismiss')}
                className="rounded p-1 text-zinc-500 hover:text-zinc-300"
              >
                <I.X size={14} />
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="col-span-12 grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label={t('home.kpis.total')}
          value={String(totalServers)}
          sub={totalServers === 0 ? t('home.kpis.total_sub_empty') : t('home.kpis.total_sub_default')}
        />
        <KpiCard
          label={t('home.kpis.healthy')}
          value={`${healthy} / ${totalServers || 0}`}
          sub={errors > 0 ? t('home.kpis.healthy_sub_errors', { count: errors }) : t('home.kpis.healthy_sub_all_ok')}
          trend={tick % 2 === 0 ? t('home.kpis.trend_live') : t('home.kpis.trend_live') + ' '}
        />
        {(() => {
          // KPI de Alertas em aberto — clicável, leva pra /alerts. Conta
          // SÓ monitoramento básico (recursos + disponibilidade). Alertas
          // de hardening/updates/cpanel vivem em outras páginas.
          const monitoringSet = new Set<string>(MONITORING_RULE_IDS);
          const open = alerts.filter(
            (a) => !a.resolvedAt && monitoringSet.has(a.ruleId),
          );
          const crit = open.filter((a) => a.severity === 'critical').length;
          const warn = open.filter((a) => a.severity === 'warning').length;
          const info = open.filter((a) => a.severity === 'info').length;
          const total = open.length;
          const tone: 'neutral' | 'warn' | 'crit' =
            crit > 0 ? 'crit' : warn > 0 ? 'warn' : 'neutral';
          const sub =
            total === 0
              ? t('home.kpis.alerts_sub_all_clear')
              : crit > 0
                ? t('home.kpis.alerts_sub_crit', { count: crit })
                : warn > 0
                  ? t('home.kpis.alerts_sub_warn', { count: warn })
                  : t('home.kpis.alerts_sub_info', { count: info });
          return (
            <KpiCard
              label={t('home.kpis.alerts_open')}
              value={String(total)}
              sub={sub}
              tone={tone}
              onClick={() => onSection('alerts')}
            />
          );
        })()}
        {(() => {
          // CVEs pendentes — respeita preferência do usuário (Configurações →
          // Notificações de vulnerabilidade). Default = só `critical`, evita
          // poluir com média/baixa que o usuário pode ter optado por ignorar.
          if (!findings) {
            return (
              <KpiCard
                label={t('home.kpis.cves_pending')}
                value="—"
                sub={t('home.kpis.awaiting_integration')}
                onClick={() => onSection('vulnerabilities')}
              />
            );
          }
          const { kev, bySeverity } = findings;
          const sel = new Set(vulnSeverities);
          const filtered = (['critical', 'high', 'medium', 'low'] as const)
            .filter((s) => sel.has(s))
            .reduce((n, s) => n + bySeverity[s], 0);
          // KEV é "sempre crítico" via override no matcher — só mostra o badge
          // KEV se o usuário tá monitorando críticos.
          const showKev = sel.has('critical') && kev > 0;
          const sevLabel =
            sel.size === 1
              ? sel.has('critical') ? t('home.kpis.sev_critical')
                : sel.has('high') ? t('home.kpis.sev_high')
                  : sel.has('medium') ? t('home.kpis.sev_medium')
                    : t('home.kpis.sev_low')
              : t('home.kpis.sev_pending');
          // Cor do sparkline acompanha a severidade do estado atual.
          const sparkColor =
            showKev
              ? '#ef4444'
              : sel.has('critical') && bySeverity.critical > 0
                ? '#f97316'
                : sel.has('high') && bySeverity.high > 0
                  ? '#f59e0b'
                  : filtered === 0
                    ? '#10b981'
                    : '#a1a1aa';
          // Tom semântico do CARD inteiro (borda + bg + cor do número).
          // Hierarquia: KEV > critical > high/medium/low > zero.
          // Zero = neutro (nada chamando atenção é a recompensa).
          const cardTone: 'neutral' | 'warn' | 'crit' | 'kev' =
            showKev
              ? 'kev'
              : sel.has('critical') && bySeverity.critical > 0
                ? 'crit'
                : filtered > 0
                  ? 'warn'
                  : 'neutral';
          const sub =
            filtered === 0
              ? t('home.kpis.all_patched')
              : showKev
                ? t('home.kpis.kev_exploited', { count: kev })
                : t('home.kpis.sub_count_sev', { count: filtered, label: sevLabel });
          return (
            <KpiCard
              label={t('home.kpis.cves_label_with_sev', { label: sevLabel })}
              value={String(filtered)}
              sub={sub}
              line={cveHistory ?? undefined}
              lineColor={sparkColor}
              trend={showKev ? t('home.kpis.trend_kev') : t('home.kpis.trend_dash')}
              tone={cardTone}
              onClick={() => onSection('vulnerabilities')}
            />
          );
        })()}
      </div>

      <div className="col-span-12 lg:col-span-8 space-y-4">
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between px-4 h-11 border-b hairline">
            <div className="flex items-center gap-3">
              <h2 className="text-[14px] font-medium">{t('home.servers_card.title')}</h2>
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
                {t('home.servers_card.see_all')} <I.ArrowR size={11} />
              </button>
            </div>
          </div>
          {totalServers === 0 ? (
            <div className="p-8 text-center">
              <div className="text-[14px] text-zinc-300 mb-1">{t('home.servers_card.empty_title')}</div>
              <p className="text-[12.5px] text-zinc-500 mb-4">{t('home.servers_card.empty_body')}</p>
              <Btn variant="primary" size="md" onClick={() => onSection('add')}>
                <I.Plus size={13} /> {t('home.servers_card.add_button')}
              </Btn>
            </div>
          ) : (
            <div className="overflow-auto">
              <table className="w-full text-[12.5px]">
                <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
                  <tr>
                    {[
                      t('home.servers_card.table_server'),
                      t('home.servers_card.table_os_panel'),
                      t('home.servers_card.table_cpu'),
                      t('home.servers_card.table_ram'),
                      t('home.servers_card.table_disk'),
                      '',
                    ].map((h, idx) => (
                      <th key={idx} className="text-left font-medium px-3 py-2 border-b hairline">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sortedServers.slice(0, 12).map((dto) => {
                    const d = dtoToDisplay(dto);
                    const snap = dto.latestSnapshot;
                    const serverAlerts = alertsByServer.get(dto.id) ?? [];
                    const sevHighest = serverAlerts.find((a) => a.severity === 'critical')
                      ? 'critical'
                      : serverAlerts.find((a) => a.severity === 'warning')
                        ? 'warning'
                        : serverAlerts.length > 0
                          ? 'info'
                          : null;
                    // Offline = mais crítico → linha em vermelho (barra + fundo).
                    const isOffline = dto.agent.installed && !dto.agent.online;
                    const rowAccent = isOffline
                      ? 'border-l-2 border-l-rose-500 bg-rose-500/[.06]'
                      : sevHighest === 'critical'
                        ? 'border-l-2 border-l-rose-500/70'
                        : sevHighest === 'warning'
                          ? 'border-l-2 border-l-amber-500/70'
                          : sevHighest === 'info'
                            ? 'border-l-2 border-l-zinc-500/50'
                            : '';
                    const osShort = snap?.osRelease
                      ? snap.osRelease.replace(/\s*\(.*\)\s*$/, '').trim()
                      : null;
                    const panelBits: ReactNode[] = [];
                    if (snap?.cpanelVersion) {
                      panelBits.push(
                        snap.latestCpanelVersion ? (
                          <span key="cp">
                            cPanel {snap.cpanelVersion}{' '}
                            <span
                              className="inline-flex items-center gap-1 px-1 py-px rounded bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30"
                              title={t('home.servers_card.panel_update_tooltip', { version: snap.latestCpanelVersion })}
                            >
                              <I.ArrowR size={9} /> {snap.latestCpanelVersion}
                            </span>
                          </span>
                        ) : (
                          <span key="cp">cPanel {snap.cpanelVersion}</span>
                        ),
                      );
                    }
                    for (const p of snap?.panels ?? []) {
                      const name =
                        p.kind === 'cpanel'
                          ? 'cPanel'
                          : p.kind === 'plesk'
                            ? 'Plesk'
                            : p.kind === 'directadmin'
                              ? 'DirectAdmin'
                              : p.kind;
                      if (p.kind === 'cpanel' && snap?.cpanelVersion) continue;
                      panelBits.push(
                        <span key={`p-${p.kind}`}>{p.version ? `${name} ${p.version}` : name}</span>,
                      );
                    }
                    return (
                      <tr
                        key={dto.id}
                        onClick={() => onOpenServer(dto)}
                        className={`border-b hairline last:border-b-0 cursor-pointer ${
                          isOffline ? 'hover:bg-rose-500/[.1]' : 'hover:bg-white/[.025]'
                        } ${rowAccent}`}
                      >
                        <td className="px-3 py-2 font-mono">
                          <div className="flex items-center gap-2 min-w-0">
                            <StatusDot kind={d.status} pulse={isOffline} />
                            <span className="truncate">{d.short}</span>
                            {isOffline && (
                              <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-mono uppercase tracking-wider bg-rose-500/15 text-rose-300 border border-rose-500/30">
                                {t('servers_list.status_offline')}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2 font-mono text-[12px]">
                          {osShort || panelBits.length > 0 ? (
                            <div className="flex flex-col leading-tight">
                              <span className="text-zinc-300 truncate">{osShort ?? '—'}</span>
                              {panelBits.length > 0 && (
                                <span className="text-[11px] text-zinc-500 truncate">
                                  {panelBits.map((b, i) => (
                                    <Fragment key={i}>
                                      {i > 0 && ' · '}
                                      {b}
                                    </Fragment>
                                  ))}
                                </span>
                              )}
                            </div>
                          ) : dto.agent.installed ? (
                            <span className="text-zinc-500">{t('home.servers_card.agent_only')}</span>
                          ) : (
                            <span className="text-zinc-600">—</span>
                          )}
                        </td>
                        <td className="px-2 py-2 w-[90px]">
                          <UtilBar pct={snap?.cpuPct ?? null} />
                        </td>
                        <td className="px-2 py-2 w-[90px]">
                          <UtilBar
                            pct={
                              snap?.ramTotalKB && snap?.ramUsedKB != null && snap.ramTotalKB > 0
                                ? (snap.ramUsedKB / snap.ramTotalKB) * 100
                                : null
                            }
                          />
                        </td>
                        <td className="px-2 py-2 w-[90px]">
                          <UtilBar
                            pct={(() => {
                              const main = pickMainFs(snap?.filesystems);
                              if (!main || main.totalKB === 0) return null;
                              return (main.usedKB / main.totalKB) * 100;
                            })()}
                          />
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

        <SecurityOverviewPanel
          servers={servers}
          alerts={alerts}
          onOpenServer={onOpenServer}
        />

        <FeatureGate code="backups.read">
          <BackupStatusPanel />
        </FeatureGate>
      </div>

      <div className="col-span-12 lg:col-span-4">
        <RecentActivityFeed now={now} servers={servers} />
      </div>
    </div>
  );
}
