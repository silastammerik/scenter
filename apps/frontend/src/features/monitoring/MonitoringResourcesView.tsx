/**
 * Aba "Recursos" da tela /monitoring — tabela consolidada com CPU, RAM,
 * disco e tráfego de rede de TODOS os servidores cadastrados. Cada
 * linha mostra valor atual + sparkline da janela escolhida (15min..24h).
 *
 * Vs HomeScreen.servers_card: aquela é uma visão resumida (12 linhas,
 * sem histórico, sem filtro). Esta é a tela de monitoramento — bate com
 * a expectativa de "ferramenta de monitoramento de servidores" (Uptime
 * Kuma, Checkmate, etc).
 *
 * Auto-refresh 30s. Worker do agent envia snapshot 1/min (default), então
 * polling mais agressivo só gastaria CPU sem trazer ponto novo.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Btn, Card, Sparkline } from '@/components/ui';
import { I } from '@/components/icons';
import { api } from '@/lib/api';

type ResourcesResponse = Awaited<ReturnType<typeof api.getMonitoringResources>>;
type ResourceRow = ResourcesResponse['rows'][number];

const WINDOW_OPTIONS = [
  { label: '15m', value: 15 },
  { label: '1h', value: 60 },
  { label: '6h', value: 360 },
  { label: '24h', value: 1440 },
];

/** Formata bytes/sec em KB/s, MB/s, GB/s — escolha conservadora pra
 *  caber em coluna estreita. */
function formatBps(bps: number | null): string {
  if (bps == null || !Number.isFinite(bps)) return '—';
  if (bps < 1024) return `${Math.round(bps)} B/s`;
  if (bps < 1024 ** 2) return `${(bps / 1024).toFixed(1)} KB/s`;
  if (bps < 1024 ** 3) return `${(bps / 1024 ** 2).toFixed(1)} MB/s`;
  return `${(bps / 1024 ** 3).toFixed(2)} GB/s`;
}

function formatKB(kb: number | null): string {
  if (kb == null) return '—';
  if (kb < 1024) return `${kb} KB`;
  if (kb < 1024 ** 2) return `${(kb / 1024).toFixed(1)} MB`;
  return `${(kb / 1024 ** 2).toFixed(1)} GB`;
}

function pctColor(p: number | null): string {
  if (p == null) return 'text-zinc-500';
  if (p >= 90) return 'text-rose-300';
  if (p >= 70) return 'text-amber-300';
  return 'text-zinc-200';
}

function pctBg(p: number | null): string {
  if (p == null) return 'bg-zinc-700/30';
  if (p >= 90) return 'bg-rose-500';
  if (p >= 70) return 'bg-amber-500';
  return 'bg-emerald-500';
}

export function MonitoringResourcesView() {
  const { t } = useTranslation('hubs', { keyPrefix: 'monitoring' });
  const [windowMin, setWindowMin] = useState<number>(60);
  const [rows, setRows] = useState<ResourceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await api.getMonitoringResources(windowMin);
      setRows(r.rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [windowMin]);

  useEffect(() => {
    void load();
    const ti = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(ti);
  }, [load]);

  const q = filter.trim().toLowerCase();
  const filteredRows = useMemo(() => {
    if (!q) return rows;
    return rows.filter((r) =>
      `${r.serverLabel} ${r.serverHostname}`.toLowerCase().includes(q),
    );
  }, [q, rows]);

  function openServer(publicId: string) {
    const path = `/servers/${publicId}`;
    window.history.pushState({}, '', path);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }

  return (
    <div className="space-y-4">
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <p className="text-[13px] text-zinc-500">{t('resources_subtitle')}</p>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-md border hairline bg-black/20 overflow-hidden text-[12px] font-mono">
            {WINDOW_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setWindowMin(opt.value)}
                className={`px-2.5 py-1 ${
                  windowMin === opt.value
                    ? 'bg-white/[.06] text-zinc-100'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <Btn size="sm" variant="outline" onClick={() => void load()}>
            <I.Refresh size={11} /> {t('refresh')}
          </Btn>
        </div>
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
          placeholder={t('resources_search_placeholder')}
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
          {q ? t('empty_filter', { query: q }) : t('resources_empty')}
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <table className="w-full text-[12.5px]">
            <thead className="text-[11px] uppercase tracking-wider text-zinc-500 font-mono">
              <tr className="border-b hairline">
                <th className="px-3 py-2.5 text-left font-medium">{t('table.server')}</th>
                <th className="px-3 py-2.5 text-left font-medium">{t('resources_col_cpu')}</th>
                <th className="px-3 py-2.5 text-left font-medium">{t('resources_col_ram')}</th>
                <th className="px-3 py-2.5 text-left font-medium">{t('resources_col_disk')}</th>
                <th className="px-3 py-2.5 text-right font-medium">{t('resources_col_net_rx')}</th>
                <th className="px-3 py-2.5 text-right font-medium">{t('resources_col_net_tx')}</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((r) => {
                const cpuSpark = r.points
                  .map((p) => p.cpuPct)
                  .filter((v): v is number => v != null);
                const ramSpark = r.points
                  .map((p) => p.ramPct)
                  .filter((v): v is number => v != null);
                const diskSpark = r.points
                  .map((p) => p.diskMaxPct)
                  .filter((v): v is number => v != null);
                const rxSpark = r.points
                  .map((p) => p.netRxBps)
                  .filter((v): v is number => v != null);
                const txSpark = r.points
                  .map((p) => p.netTxBps)
                  .filter((v): v is number => v != null);
                return (
                  <tr
                    key={r.serverPublicId}
                    onClick={() => openServer(r.serverPublicId)}
                    className={`border-b hairline last:border-b-0 hover:bg-white/[.025] cursor-pointer ${
                      !r.agentOnline ? 'opacity-50' : ''
                    }`}
                  >
                    <td className="px-3 py-2.5 font-mono">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-block w-2 h-2 rounded-full ${
                            r.agentOnline ? 'bg-emerald-400' : 'bg-zinc-500'
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="text-zinc-100 truncate">{r.serverLabel}</div>
                          <div className="text-[11px] text-zinc-500 truncate">{r.serverHostname}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 min-w-[160px]">
                      <ResourceCell
                        valueLabel={r.current.cpuPct != null ? `${Math.round(r.current.cpuPct)}%` : '—'}
                        valueClass={pctColor(r.current.cpuPct)}
                        sub={r.current.cpuCores ? `${r.current.cpuCores} cores` : null}
                        bar={r.current.cpuPct}
                        spark={cpuSpark}
                      />
                    </td>
                    <td className="px-3 py-2.5 min-w-[160px]">
                      <ResourceCell
                        valueLabel={r.current.ramPct != null ? `${Math.round(r.current.ramPct)}%` : '—'}
                        valueClass={pctColor(r.current.ramPct)}
                        sub={
                          r.current.ramTotalKB != null
                            ? `${formatKB(r.current.ramUsedKB)} / ${formatKB(r.current.ramTotalKB)}`
                            : null
                        }
                        bar={r.current.ramPct}
                        spark={ramSpark}
                      />
                    </td>
                    <td className="px-3 py-2.5 min-w-[160px]">
                      <ResourceCell
                        valueLabel={r.current.diskMaxPct != null ? `${Math.round(r.current.diskMaxPct)}%` : '—'}
                        valueClass={pctColor(r.current.diskMaxPct)}
                        sub={r.current.diskMaxMount}
                        bar={r.current.diskMaxPct}
                        spark={diskSpark}
                      />
                    </td>
                    <td className="px-3 py-2.5 text-right min-w-[120px]">
                      <div className="font-mono text-zinc-200">{formatBps(r.current.netRxBps)}</div>
                      {rxSpark.length > 1 && (
                        <div className="w-[100px] ml-auto text-[var(--accent)]">
                          <Sparkline data={rxSpark} w={100} h={20} stroke="currentColor" area />
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right min-w-[120px]">
                      <div className="font-mono text-zinc-200">{formatBps(r.current.netTxBps)}</div>
                      {txSpark.length > 1 && (
                        <div className="w-[100px] ml-auto text-cyan-400">
                          <Sparkline data={txSpark} w={100} h={20} stroke="currentColor" area />
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}

function ResourceCell({
  valueLabel,
  valueClass,
  sub,
  bar,
  spark,
}: {
  valueLabel: string;
  valueClass: string;
  sub: string | null;
  /** % atual (0..100) — usado pra cor da barra. */
  bar: number | null;
  spark: number[];
}) {
  const v = bar == null ? 0 : Math.max(0, Math.min(100, bar));
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2">
        <span className={`font-mono text-[13px] tabnum ${valueClass}`}>{valueLabel}</span>
        {sub && <span className="text-[10.5px] text-zinc-500 truncate">{sub}</span>}
      </div>
      <div className="h-1 rounded-full bg-white/[.06] overflow-hidden">
        <div className={`h-full ${pctBg(bar)}`} style={{ width: `${v}%` }} />
      </div>
      {spark.length > 1 && (
        <div className="text-zinc-500">
          <Sparkline data={spark} w={140} h={18} stroke="currentColor" area />
        </div>
      )}
    </div>
  );
}
