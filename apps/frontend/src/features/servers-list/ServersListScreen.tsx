/**
 * Tela `/servers` — listagem geral de todos os servidores cadastrados.
 *
 * Diferença vs HomeScreen.servers_card:
 *   • Esta é a tabela completa (sem corte de 12), com filtros, sort
 *     por qualquer coluna e ações inline (refresh + delete).
 *   • Mostra coluna "Alertas" agregando counts do security audit (ou
 *     caindo pra alertas do threshold engine quando o audit não rodou).
 *
 * Extraída de `pages/Dashboard.tsx` no Slice 5 da decomposição.
 */

import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { activeIntlTag } from '@/lib/intl';
import type { AlertDTO, ServerDTO } from '@repo/types';
import { I } from '@/components/icons';
import { Btn, Card, StatusDot } from '@/components/ui';
import { useAlerts } from '@/hooks/useServers';
import { dtoToDisplay } from '@/lib/displayServer';
import { api } from '@/lib/api';
import { pickMainFs } from '@/lib/filesystems';
import { HelpLink } from '@/components/HelpLink';
import { UtilBar } from '@/features/home/UtilBar';
import { DeleteServerDialog } from '@/features/server-detail/dialogs/DeleteServerDialog';
import type { DashboardSection } from '@/pages/Dashboard';

export function ServersListScreen({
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
  const { t } = useTranslation('dashboard');
  const { alerts } = useAlerts();
  const [filter, setFilter] = useState<'all' | 'problems'>('all');

  // Agrupa alertas por serverId pra renderizar contagem na linha + cor.
  const alertsByServer = useMemo(() => {
    const m = new Map<string, AlertDTO[]>();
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

  // Um servidor é "problema" se tem alerta aberto OU está offline (agent
  // instalado mas sem heartbeat) OU teve erro de coleta. Offline entra mesmo
  // antes do sweep abrir o alerta agent_offline — é o estado mais crítico.
  const isProblem = (s: ServerDTO) =>
    (alertsByServer.get(s.id)?.length ?? 0) > 0 ||
    (s.agent.installed && !s.agent.online) ||
    !!s.lastError;

  const baseServers = filter === 'problems' ? servers.filter(isProblem) : servers;

  // Conta só servidores da lista atual — `alertsByServer.size` sozinho inclui
  // IDs órfãos (servidor deletado mas alerta ainda no cache), o que fazia
  // "com problemas" passar de "todos".
  const problemsCount = servers.reduce((n, s) => n + (isProblem(s) ? 1 : 0), 0);

  // Sort state — chave + direção. Clicar no mesmo header inverte; clicar
  // em outro header reseta pra asc. Default: ordem original (createdAt).
  type SortKey =
    | null
    | 'label'
    | 'os'
    | 'group'
    | 'load'
    | 'cpu'
    | 'ram'
    | 'disk'
    | 'alerts'
    | 'status';
  const [sortKey, setSortKey] = useState<SortKey>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const toggleSort = (k: Exclude<SortKey, null>) => {
    if (sortKey === k) {
      setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
    } else {
      setSortKey(k);
      setSortDir('asc');
    }
  };

  /** Extrai valor comparável pra cada chave. Nulls vão pro fim. */
  const sortValue = (s: ServerDTO, k: Exclude<SortKey, null>): number | string | null => {
    const snap = s.latestSnapshot;
    switch (k) {
      case 'label':
        return (s.label ?? '').toLowerCase();
      case 'os':
        return (snap?.osRelease ?? '').toLowerCase();
      case 'group':
        return (s.group ?? '').toLowerCase();
      case 'load':
        return snap?.loadAvg1 ?? null;
      case 'cpu':
        return snap?.cpuPct ?? null;
      case 'ram': {
        if (!snap?.ramTotalKB || snap.ramUsedKB == null || snap.ramTotalKB === 0) return null;
        return (snap.ramUsedKB / snap.ramTotalKB) * 100;
      }
      case 'disk': {
        const fs = pickMainFs(snap?.filesystems);
        if (!fs || fs.totalKB === 0) return null;
        return (fs.usedKB / fs.totalKB) * 100;
      }
      case 'alerts': {
        // Coluna "Alertas" agora é dirigida pelo audit de segurança: fail
        // vale 10× warn pra cravar vulneráveis no topo (desc).
        const c = s.latestSnapshot?.securityCounts;
        if (!c) return alertsByServer.get(s.id)?.length ?? 0;
        return c.fail * 10 + c.warn;
      }
      case 'status':
        // online > stale > offline > error. Asc = melhor estado primeiro.
        if (s.lastError) return 3;
        if (!s.agent.online) return 2;
        if (!snap) return 1;
        return 0;
    }
  };

  // Servidores OFFLINE sempre primeiro — chave de ordenação PRIMÁRIA, acima
  // de qualquer sort escolhido (nome, CPU, etc.). É o estado mais crítico, o
  // user quer ver "o que sumiu" no topo sem precisar caçar.
  const offlineRank = (s: ServerDTO) => (s.agent.installed && !s.agent.online ? 0 : 1);

  const visibleServers = useMemo(() => {
    const arr = [...baseServers];
    const dir = sortDir === 'asc' ? 1 : -1;
    arr.sort((a, b) => {
      // 1ª chave: offline no topo.
      const oa = offlineRank(a);
      const ob = offlineRank(b);
      if (oa !== ob) return oa - ob;
      // 2ª chave: o sort escolhido (ou nome asc se nenhum).
      if (!sortKey) {
        return (a.label ?? '').localeCompare(b.label ?? '', activeIntlTag(), { sensitivity: 'base' });
      }
      const va = sortValue(a, sortKey);
      const vb = sortValue(b, sortKey);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
      return String(va).localeCompare(String(vb), activeIntlTag()) * dir;
    });
    return arr;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseServers, sortKey, sortDir, alertsByServer]);

  // Dialog de exclusão controlado pela linha clicada — null = fechado.
  const [deleteTarget, setDeleteTarget] = useState<ServerDTO | null>(null);
  const handleRefresh = async (id: string) => {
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
          <h1 className="text-[22px] font-medium tracking-tight inline-flex items-center gap-2">
            {t('servers_list.title')} <HelpLink anchor="servidores" />
          </h1>
          <p className="text-[13px] text-zinc-500 mt-0.5">
            {t('servers_list.registered', { count: servers.length })}
            {(counts.critical > 0 || counts.warning > 0) && (
              <>
                {' · '}
                {counts.critical > 0 && (
                  <span className="text-rose-300 font-mono">
                    {t('servers_list.critical', { count: counts.critical })}
                  </span>
                )}
                {counts.critical > 0 && counts.warning > 0 && (
                  <span className="text-zinc-600"> · </span>
                )}
                {counts.warning > 0 && (
                  <span className="text-amber-300 font-mono">
                    {t('servers_list.warning', { count: counts.warning })}
                  </span>
                )}
              </>
            )}
          </p>
        </div>
        <div className="flex gap-2 items-center flex-wrap">
          {problemsCount > 0 && (
            <div className="inline-flex rounded-md border hairline bg-black/20 overflow-hidden text-[12px] font-mono">
              <button
                type="button"
                onClick={() => setFilter('all')}
                className={`px-3 py-1.5 ${
                  filter === 'all' ? 'bg-white/[.06] text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {t('servers_list.filter_all', { count: servers.length })}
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
                {t('servers_list.filter_problems', { count: problemsCount })}
              </button>
            </div>
          )}
          <Btn variant="outline" size="md" onClick={() => void reload()}>
            <I.Refresh size={13} /> {t('servers_list.refresh')}
          </Btn>
          <Btn variant="primary" size="md" onClick={() => onSection('add')}>
            <I.Plus size={13} /> {t('servers_list.add')}
          </Btn>
        </div>
      </div>
      <Card className="overflow-hidden">
        {servers.length === 0 ? (
          <div className="p-10 text-center text-zinc-500">
            {t('servers_list.empty_state_prefix')} <span className="text-zinc-200">{t('servers_list.empty_state_action')}</span> {t('servers_list.empty_state_suffix')}
          </div>
        ) : (
          <div className="overflow-auto">
            <table className="w-full text-[13px]">
              <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
                <tr>
                  {(
                    [
                      [t('servers_list.table.server'), 'label'],
                      [t('servers_list.table.os_panel'), 'os'],
                      [t('servers_list.table.group'), 'group'],
                      [t('servers_list.table.load'), 'load'],
                      [t('servers_list.table.cpu'), 'cpu'],
                      [t('servers_list.table.ram'), 'ram'],
                      [t('servers_list.table.disk'), 'disk'],
                      [t('servers_list.table.alerts'), 'alerts'],
                      ['', null],
                    ] as const
                  ).map(([h, k]) => {
                    const active = k !== null && sortKey === k;
                    return (
                      <th
                        key={h}
                        className="text-left font-medium px-3 py-2.5 border-b hairline"
                      >
                        {k ? (
                          <button
                            type="button"
                            onClick={() => toggleSort(k)}
                            className={`inline-flex items-center gap-1 -mx-1 px-1 rounded hover:bg-white/[.04] transition-colors ${
                              active ? 'text-zinc-100' : ''
                            }`}
                            title={t('servers_list.sort_tooltip')}
                          >
                            <span>{h}</span>
                            <span
                              className={`text-[9px] font-mono ${
                                active ? 'text-zinc-200' : 'text-zinc-600'
                              }`}
                            >
                              {active ? (sortDir === 'asc' ? '▲' : '▼') : '↕'}
                            </span>
                          </button>
                        ) : (
                          h
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {visibleServers.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-3 py-10 text-center text-[12.5px] text-zinc-500">
                      {t('servers_list.empty_filter')}
                    </td>
                  </tr>
                ) : null}
                {visibleServers.map((dto) => {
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
                  // Offline = estado mais crítico → linha em vermelho (barra +
                  // fundo) mesmo antes do alerta agent_offline abrir.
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
                          <StatusDot kind={d.status} pulse={dto.agent.installed && !dto.agent.online} />
                          <div className="flex flex-col min-w-0">
                            <span className="flex items-center gap-1.5 min-w-0">
                              <span className="text-zinc-100 truncate">{dto.label}</span>
                              {dto.agent.installed && !dto.agent.online && (
                                <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-mono uppercase tracking-wider bg-rose-500/15 text-rose-300 border border-rose-500/30">
                                  {t('servers_list.status_offline')}
                                </span>
                              )}
                            </span>
                            <span className="text-[11px] text-zinc-500 truncate">
                              {dto.hostname}{dto.port ? `:${dto.port}` : ''}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2 font-mono text-[12px]">
                        {(() => {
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
                                    title={t('servers_list.cpanel_patch_available', { version: snap.latestCpanelVersion })}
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
                              <span key={`p-${p.kind}`}>
                                {p.version ? `${name} ${p.version}` : name}
                              </span>,
                            );
                          }
                          if (!osShort && panelBits.length === 0) {
                            return dto.agent.installed ? (
                              <span className="text-zinc-500">agent-only</span>
                            ) : (
                              <span className="text-zinc-600">—</span>
                            );
                          }
                          return (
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
                          );
                        })()}
                      </td>
                      <td className="px-3 py-2 text-zinc-300">{dto.group ?? '—'}</td>
                      <td className="px-3 py-2 font-mono text-[12px] text-zinc-300 tabnum">
                        {snap?.loadAvg1 != null ? snap.loadAvg1.toFixed(2) : '—'}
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
                      <td className="px-3 py-2 font-mono text-[12px] whitespace-nowrap">
                        {(() => {
                          const sc = dto.latestSnapshot?.securityCounts;

                          let fail = 0;
                          let warn = 0;
                          let info = 0;
                          let titleAttr = '';

                          if (sc) {
                            fail = sc.fail;
                            warn = sc.warn;
                            const total = sc.fail + sc.warn + sc.pass + sc.unknown;
                            titleAttr = t('servers_list.security_counts_tooltip', {
                              fail: sc.fail,
                              warn: sc.warn,
                              pass: sc.pass,
                              total,
                            });
                          } else if (serverAlerts.length > 0) {
                            fail = serverAlerts.filter((a) => a.severity === 'critical').length;
                            warn = serverAlerts.filter((a) => a.severity === 'warning').length;
                            info = serverAlerts.filter((a) => a.severity === 'info').length;
                            titleAttr = serverAlerts
                              .map((a) => `${a.severity.toUpperCase()}: ${a.title}`)
                              .join('\n');
                          }

                          if (fail === 0 && warn === 0 && info === 0) {
                            return <span className="text-zinc-600">—</span>;
                          }
                          return (
                            <span title={titleAttr} className="inline-flex items-center gap-1.5">
                              {fail > 0 && (
                                <span className="text-rose-300 tabnum">⨯ {fail}</span>
                              )}
                              {warn > 0 && (
                                <span className="text-amber-300 tabnum">⚠ {warn}</span>
                              )}
                              {info > 0 && fail === 0 && warn === 0 && (
                                <span className="text-zinc-400 tabnum">● {info}</span>
                              )}
                            </span>
                          );
                        })()}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <Btn variant="ghost" size="sm" onClick={() => void handleRefresh(dto.id)}>
                          <I.Refresh size={11} />
                        </Btn>
                        <Btn variant="ghost" size="sm" onClick={() => setDeleteTarget(dto)}>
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
      {deleteTarget && (
        <DeleteServerDialog
          dto={deleteTarget}
          onCancel={() => setDeleteTarget(null)}
          onDeleted={async () => {
            setDeleteTarget(null);
            await reload();
          }}
        />
      )}
    </div>
  );
}
