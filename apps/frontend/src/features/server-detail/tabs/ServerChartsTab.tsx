/**
 * Aba "Gráficos" do ServerDetail — séries temporais de CPU, RAM, Load,
 * Ping, conexões e disco. Auto-refresh 15s; cache module-level pra evitar
 * piscar quando o user navega de e volta. Hidrata inicial do cache.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtDateTime } from '@/lib/intl';
import type { HistoryMetric, HistoryResponse, HistorySeries } from '@repo/types';
import { api } from '@/lib/api';
import { Card } from '@/components/ui';
import { LineChart } from '@/components/LineChart';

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
const cacheKey = (serverId: string, sinceMin: number) => `${serverId}:${sinceMin}`;

export function ServerChartsTab({ serverId }: { serverId: string }) {
  const { t } = useTranslation('server', { keyPrefix: 'charts_tab' });
  const CHART_TITLES: Record<HistoryMetric, string> = {
    cpuPct: t('cards.cpu'),
    ramPct: t('cards.ram'),
    loadAvg1: t('cards.load1'),
    pingLatencyMs: t('cards.ping'),
    connCount: t('cards.connections'),
    diskUsedPct: t('cards.disk_root'),
  };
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
          <span className="text-[11px] uppercase tracking-wider text-zinc-500">{t('range_label')}</span>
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
                  {t('history_since')}{' '}
                  <span className="text-zinc-300">
                    {fmtDateTime(firstDataAt, {
                      day: '2-digit',
                      month: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              )}
              <div>
                {t('bucket_info', {
                  seconds: history.bucketSec,
                  count: history.series[0]?.points.length ?? 0,
                })}
                {totalValid > 0 && <> · {t('measurements', { count: totalValid })}</>}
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
          <div
            className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-200 inline-flex items-center gap-2 font-mono"
            dangerouslySetInnerHTML={{
              __html: t('low_history_warning_html', {
                got: Math.round(dataMs / 60_000),
                want: sinceMin,
              }),
            }}
          />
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
                  <div className="text-[11px] uppercase tracking-wider text-zinc-500">{CHART_TITLES[card.metric]}</div>
                  <div className="font-mono text-[22px] tabnum text-zinc-100 mt-0.5">
                    {cur != null ? (card.format ? card.format(cur) : cur.toFixed(1)) : '—'}
                    <span className="text-[12px] text-zinc-500 ml-1">{card.unit}</span>
                  </div>
                </div>
                {series && series.min != null && series.max != null && (
                  <div className="text-[10.5px] font-mono text-zinc-500 text-right leading-tight">
                    {t('card_min_label')} {(card.format ? card.format(series.min) : series.min.toFixed(1))}{card.unit}
                    <br />
                    {t('card_max_label')} {(card.format ? card.format(series.max) : series.max.toFixed(1))}{card.unit}
                  </div>
                )}
              </div>
              {!history && !series ? (
                <div className="h-[100px] grid place-items-center text-zinc-600 text-[11px] font-mono">
                  {t('loading')}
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
        <span dangerouslySetInnerHTML={{ __html: t('footer_html') }} />
      </Card>
    </div>
  );
}
