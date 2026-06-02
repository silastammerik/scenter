/**
 * Tela `/monitoring` — visão consolidada de probes HTTP de todos os
 * servidores. Cada linha representa um probe agendado (cron) que faz
 * GET periódico a um target (URL pública do servidor) via proxy
 * outbound. Pra cada probe mostra status atual + métricas da janela
 * (avg, p95, uptime%) + sparkline.
 *
 * Auto-refresh 15s (workers gravam continuamente; queremos ver pontos
 * novos quase em tempo real).
 *
 * Extraída de `pages/Dashboard.tsx` no Slice 7 da decomposição.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Btn, Card } from '@/components/ui';
import { I } from '@/components/icons';
import { LineChart } from '@/components/LineChart';
import { api } from '@/lib/api';
import { formatAge, useNowTick } from '@/hooks/useServers';
import { HelpLink } from '@/components/HelpLink';
import { MonitoringResourcesView } from '@/features/monitoring/MonitoringResourcesView';
import { useEntitlements } from '@/lib/EntitlementsContext';
import { FeatureLocked } from '@/components/FeatureGate';

type MonitoringTab = 'resources' | 'probes';

type MonitoringRow = Awaited<ReturnType<typeof api.getMonitoringProxyProbes>>['rows'][number];

export function MonitoringScreen() {
  const { t } = useTranslation('hubs', { keyPrefix: 'monitoring' });
  const { has, loading: entLoading } = useEntitlements();
  // Default na aba "Recursos" — é o que cobre a maioria dos casos de
  // monitoramento (CPU/RAM/disco/network). Probes ficam pra checks
  // específicos de conectividade externa (HTTP, SSL expiry, etc).
  const [tab, setTab] = useState<MonitoringTab>('resources');
  const [windowMin, setWindowMin] = useState<number>(1440);
  const [rows, setRows] = useState<MonitoringRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const now = useNowTick();

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await api.getMonitoringProxyProbes(windowMin, 60);
      setRows(r.rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [windowMin]);

  useEffect(() => {
    // Não desperdiça request quando a aba probes não está visível.
    if (tab !== 'probes') return;
    // Sem a feature de probes → não chama a API (evita 402).
    if (entLoading || !has('monitoring.probes')) return;
    void load();
    const ti = window.setInterval(() => void load(), 15_000);
    return () => window.clearInterval(ti);
  }, [load, tab, has, entLoading]);


  const q = filter.trim().toLowerCase();
  const filteredRows = useMemo(() => {
    if (!q) return rows;
    return rows.filter((r) =>
      `${r.serverLabel} ${r.serverHostname} ${r.probeName} ${r.probeTarget}`
        .toLowerCase()
        .includes(q),
    );
  }, [q, rows]);

  function openServerProbes(serverPublicId: string) {
    const path = `/servers/${serverPublicId}/probes`;
    window.history.pushState({}, '', path);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }

  return (
    <div className="p-5 max-w-7xl mx-auto w-full space-y-4">
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-[22px] font-medium tracking-tight flex items-center gap-2">
            {t('title')} <HelpLink anchor="probes" />
          </h1>
          <p className="text-[13px] text-zinc-500 mt-0.5">{t('subtitle')}</p>
        </div>
      </div>

      <div className="inline-flex rounded-md border hairline bg-black/20 overflow-hidden text-[12.5px] font-mono">
        <button
          type="button"
          onClick={() => setTab('resources')}
          className={`px-3 py-1.5 ${
            tab === 'resources' ? 'bg-white/[.06] text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          {t('tab_resources')}
        </button>
        <button
          type="button"
          onClick={() => setTab('probes')}
          className={`px-3 py-1.5 ${
            tab === 'probes' ? 'bg-white/[.06] text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          {t('tab_probes')}
        </button>
      </div>

      {tab === 'resources' && <MonitoringResourcesView />}

      {/* Probes é feature de plano superior (monitoring.probes). */}
      {tab === 'probes' && !entLoading && !has('monitoring.probes') && (
        <FeatureLocked feature="monitoring.probes" className="max-w-2xl" />
      )}

      {tab === 'probes' && has('monitoring.probes') && (
        <>
          <div className="flex items-center gap-2 justify-end">
            <select
              value={windowMin}
              onChange={(e) => setWindowMin(Number(e.target.value))}
              className="text-[12px] font-mono rounded-md border hairline bg-[#070709] text-zinc-200 px-2 py-1.5"
            >
              <option value={60}>{t('window_1h')}</option>
              <option value={360}>{t('window_6h')}</option>
              <option value={1440}>{t('window_24h')}</option>
              <option value={4320}>{t('window_3d')}</option>
              <option value={10080}>{t('window_7d')}</option>
            </select>
            <Btn size="sm" variant="outline" onClick={() => void load()}>
              <I.Refresh size={11} /> {t('refresh')}
            </Btn>
          </div>

          <div className="relative">
            <I.Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none"
            />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={t('search_placeholder')}
              className="w-full rounded-md border hairline bg-[#070709] text-zinc-100 pl-9 pr-3 py-2 text-[13px] outline-none focus:ring-1 focus:ring-amber-500/40"
            />
          </div>

          {error && (
            <Card className="p-3 border border-rose-500/30 bg-rose-500/10 text-[12px] text-rose-200">
              {error}
            </Card>
          )}

          {loading && rows.length === 0 ? (
        <div className="text-zinc-500 font-mono text-[12.5px] p-5">{t('loading')}</div>
      ) : filteredRows.length === 0 ? (
        <Card className="p-6 text-center text-[12.5px] text-zinc-500">
          {q ? t('empty_filter', { query: q }) : t('empty_default')}
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <table className="w-full text-[12.5px]">
            <thead className="text-[11px] uppercase tracking-wider text-zinc-500 font-mono">
              <tr className="border-b hairline">
                <th className="px-3 py-2.5 text-left font-medium">{t('table.server')}</th>
                <th className="px-3 py-2.5 text-left font-medium">{t('table.probe')}</th>
                <th className="px-3 py-2.5 text-right font-medium">{t('table.last')}</th>
                <th className="px-3 py-2.5 text-right font-medium">{t('table.avg')}</th>
                <th className="px-3 py-2.5 text-right font-medium">{t('table.p95')}</th>
                <th className="px-3 py-2.5 text-right font-medium">{t('table.uptime')}</th>
                <th className="px-3 py-2.5 text-left font-medium pl-4">{t('table.sparkline')}</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((r) => (
                <MonitoringRowComp
                  key={r.probePublicId}
                  row={r}
                  now={now}
                  onClick={() => openServerProbes(r.serverPublicId)}
                />
              ))}
            </tbody>
          </table>
        </Card>
      )}
        </>
      )}
    </div>
  );
}

function MonitoringRowComp({
  row,
  now,
  onClick,
}: {
  row: MonitoringRow;
  now: number;
  onClick: () => void;
}) {
  const { t } = useTranslation('hubs', { keyPrefix: 'monitoring' });
  // Probe vermelho-vivo só quando NÃO temos sinal contrário do agent.
  // Se o agent reportou recentemente, o servidor está OK e o ICMP só
  // está sendo bloqueado pelo firewall → âmbar (aviso, não falha).
  const icmpBlocked = row.lastOk === false && row.agentOnline;
  const dot = !row.probeEnabled
    ? 'bg-zinc-500'
    : row.lastOk === true
      ? 'bg-emerald-400'
      : icmpBlocked
        ? 'bg-amber-400'
        : row.lastOk === false
          ? 'bg-rose-400'
          : 'bg-amber-400';
  const uptime =
    row.windowTotal > 0 ? Math.round((row.windowOk / row.windowTotal) * 100) : null;
  const uptimeColor =
    uptime == null
      ? 'text-zinc-500'
      : uptime >= 99
        ? 'text-emerald-300'
        : uptime >= 95
          ? 'text-amber-300'
          : 'text-rose-300';
  const sparkPoints = row.recentPoints.map((p) => ({
    t: p.at,
    v: p.ok && p.latencyMs != null ? p.latencyMs : null,
  }));
  const lastMs = row.lastRunAt ? new Date(row.lastRunAt).getTime() : null;
  return (
    <tr
      onClick={onClick}
      className="border-b hairline last:border-b-0 hover:bg-white/[.025] cursor-pointer"
    >
      <td className="px-3 py-2.5 font-mono">
        <div className="flex items-center gap-2">
          <span className={`inline-block w-2 h-2 rounded-full ${dot}`} />
          <div className="min-w-0">
            <div className="text-zinc-100 truncate">{row.serverLabel}</div>
            <div className="text-[11px] text-zinc-500 truncate">{row.serverHostname}</div>
          </div>
        </div>
      </td>
      <td className="px-3 py-2.5">
        <div className="text-zinc-200 truncate">{row.probeName}</div>
        <div className="text-[11px] font-mono text-zinc-500 truncate max-w-[240px]">
          → {row.probeTarget}
        </div>
        {!row.probeEnabled && (
          <span className="inline-block mt-0.5 text-[10px] px-1.5 py-0.5 rounded bg-zinc-700/60 text-zinc-300 ring-1 ring-zinc-600/40">
            {t('row_paused')}
          </span>
        )}
      </td>
      <td className="px-3 py-2.5 text-right font-mono">
        <div className="text-zinc-200">
          {row.lastLatencyMs != null ? `${row.lastLatencyMs} ms` : '—'}
        </div>
        <div className="text-[11px] text-zinc-500">
          {lastMs ? t('row_last_ago', { age: formatAge(lastMs, now) }) : '—'}
        </div>
        {row.lastError && row.lastOk === false && (
          icmpBlocked ? (
            <div
              className="text-[10.5px] text-amber-300 truncate max-w-[180px]"
              title={t('row_icmp_blocked_tooltip', { error: row.lastError })}
            >
              {t('row_icmp_blocked_short')}
            </div>
          ) : (
            <div className="text-[10.5px] text-rose-300 truncate max-w-[180px]" title={row.lastError}>
              {row.lastError}
            </div>
          )
        )}
      </td>
      <td className="px-3 py-2.5 text-right font-mono text-zinc-300">
        {row.windowAvgLatencyMs != null ? `${row.windowAvgLatencyMs} ms` : '—'}
      </td>
      <td className="px-3 py-2.5 text-right font-mono text-zinc-300">
        {row.windowP95LatencyMs != null ? `${row.windowP95LatencyMs} ms` : '—'}
      </td>
      <td className={`px-3 py-2.5 text-right font-mono ${uptimeColor}`}>
        {uptime != null ? `${uptime}%` : '—'}
      </td>
      <td className="px-3 py-2.5 pl-4 min-w-[180px]" onClick={(e) => e.stopPropagation()}>
        {sparkPoints.length > 1 ? (
          <LineChart
            points={sparkPoints}
            width={200}
            height={36}
            color={row.lastOk === false ? '#f43f5e' : 'var(--accent)'}
            unit="ms"
          />
        ) : (
          <div className="h-[36px] grid place-items-center text-[10.5px] text-zinc-600 font-mono">
            {t('row_no_data')}
          </div>
        )}
      </td>
    </tr>
  );
}
