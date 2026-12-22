/**
 * Página de Backups — matriz visual (heatmap) + tabela detalhada com
 * dados reais por servidor. Auto-refresh a cada 60s.
 *
 * Coleta: agent envia `cpanelBackups` no heartbeat → backend faz upsert
 * idempotente em `BackupRun` por (serverId, source, runDate). Hoje
 * cobertura completa é cPanel; Plesk/external entram em iteração futura.
 *
 * Extraída de `pages/Dashboard.tsx` no Slice 6 da decomposição.
 */

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { fmtDate } from '@/lib/intl';
import type { BackupMatrixResponse } from '@repo/types';
import { Btn, Card } from '@/components/ui';
import { I } from '@/components/icons';
import { api } from '@/lib/api';
import { HelpLink } from '@/components/HelpLink';
import { KpiBox } from '@/components/KpiBox';
import { useEntitlements } from '@/lib/EntitlementsContext';
import { FeatureLocked } from '@/components/FeatureGate';

const STATUS_COLOR: Record<string, string> = {
  ok: '#10b981',
  partial: '#f59e0b',
  fail: '#f43f5e',
  late: '#06b6d4',
  unknown: '#52525b',
};

export function BackupsScreen() {
  const { t } = useTranslation('backups');
  const { has, loading: entLoading } = useEntitlements();
  const STATUS_LABEL: Record<string, string> = {
    ok: t('status_label.ok'),
    partial: t('status_label.partial'),
    fail: t('status_label.fail'),
    late: t('status_label.late'),
    unknown: t('status_label.unknown'),
  };
  const [days, setDays] = useState<number>(7);
  const [matrix, setMatrix] = useState<BackupMatrixResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const m = await api.getBackupMatrix(days);
      setMatrix(m);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    if (entLoading) return;
    if (!has('backups.read')) {
      setLoading(false);
      return;
    }
    void load();
    const ti = window.setInterval(() => void load(), 60_000);
    return () => window.clearInterval(ti);
  }, [load, has, entLoading]);

  const totals = useMemo(() => {
    if (!matrix) return { servers: 0, withBackup: 0, lastOk: 0, lastFail: 0, lastLate: 0 };
    const servers = matrix.rows.length;
    const withBackup = matrix.rows.filter((r) => r.lastStatus != null).length;
    const lastOk = matrix.rows.filter((r) => r.lastStatus === 'ok').length;
    const lastFail = matrix.rows.filter(
      (r) => r.lastStatus === 'fail' || r.lastStatus === 'partial',
    ).length;
    const lastLate = matrix.rows.filter((r) => r.lastStatus === 'late').length;
    return { servers, withBackup, lastOk, lastFail, lastLate };
  }, [matrix]);

  // Sem a feature no plano → estado de upgrade (sem chamar a API).
  if (!entLoading && !has('backups.read')) {
    return <FeatureLocked feature="backups.read" />;
  }

  return (
    <div className="p-5 space-y-4 max-w-7xl mx-auto w-full">
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-[22px] font-medium tracking-tight inline-flex items-center gap-2">
            {t('header.title')} <HelpLink anchor="backups" />
          </h1>
          <p className="text-[13px] text-zinc-500 mt-0.5">{t('header.subtitle')}</p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="text-[12px] font-mono rounded-md border hairline bg-[#070709] text-zinc-200 px-2 py-1.5"
          >
            <option value={7}>{t('header.range_7')}</option>
            <option value={14}>{t('header.range_14')}</option>
            <option value={30}>{t('header.range_30')}</option>
          </select>
          <Btn size="sm" variant="outline" onClick={() => void load()}>
            <I.Refresh size={11} /> {t('header.refresh')}
          </Btn>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <KpiBox label={t('kpi.servers')} value={totals.servers} tone="neutral" />
        <KpiBox label={t('kpi.with_backup')} value={totals.withBackup} tone="neutral" />
        <KpiBox label={t('kpi.last_ok')} value={totals.lastOk} tone="ok" />
        <KpiBox label={t('kpi.failing')} value={totals.lastFail} tone="bad" />
        <KpiBox label={t('kpi.late')} value={totals.lastLate} tone="muted" />
      </div>

      {error && (
        <Card className="p-3 border border-rose-500/30 bg-rose-500/10 text-[12px] text-rose-200">
          {error}
        </Card>
      )}

      <Card className="p-4 overflow-hidden">
        <div className="flex items-baseline justify-between mb-3 flex-wrap gap-2">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 font-mono">
            {t('heatmap.title', { days })}
          </div>
          <div className="flex gap-3 text-[11px] font-mono text-zinc-500">
            {(['ok', 'late', 'partial', 'fail', 'unknown'] as const).map((k) => (
              <span key={k} className="inline-flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-sm"
                  style={{ background: STATUS_COLOR[k] }}
                />
                {STATUS_LABEL[k]}
              </span>
            ))}
          </div>
        </div>
        {loading && !matrix ? (
          <div className="text-zinc-500 font-mono text-[12.5px]">{t('heatmap.loading')}</div>
        ) : !matrix || matrix.rows.length === 0 ? (
          <div className="text-zinc-500 text-[13px] p-4 text-center">{t('heatmap.no_servers')}</div>
        ) : (
          <div className="overflow-x-auto">
            <div
              className="grid gap-1"
              style={{
                gridTemplateColumns: `200px repeat(${days}, minmax(20px, 1fr))`,
                minWidth: 600,
              }}
            >
              <div />
              {matrix.days.map((ymd) => {
                const dayLabel = fmtDate(`${ymd}T00:00:00Z`, {
                  day: '2-digit',
                  month: '2-digit',
                  timeZone: 'UTC',
                });
                return (
                  <div
                    key={ymd}
                    className="text-[10px] font-mono text-zinc-500 text-center"
                    title={ymd}
                  >
                    {dayLabel}
                  </div>
                );
              })}
              {matrix.rows.map((row) => (
                <Fragment key={row.serverId}>
                  <div
                    className="text-[11.5px] font-mono text-zinc-300 truncate pr-2 leading-6"
                    title={row.serverHostname}
                  >
                    {row.serverLabel}
                  </div>
                  {row.cells.map((cell, j) => {
                    const color = cell ? STATUS_COLOR[cell] : 'rgba(255,255,255,.04)';
                    const label = cell ? STATUS_LABEL[cell] : t('heatmap.no_collection');
                    return (
                      <div
                        key={`${row.serverId}-${j}`}
                        className="h-6 rounded"
                        style={{
                          background: color,
                          opacity: !cell ? 1 : cell === 'ok' ? 0.65 : 0.9,
                        }}
                        title={`${matrix.days[j]}: ${label}`}
                      />
                    );
                  })}
                </Fragment>
              ))}
            </div>
          </div>
        )}
      </Card>

      <Card className="overflow-hidden">
        <table className="w-full text-[13px] border-separate" style={{ borderSpacing: 0 }}>
          <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
            <tr>
              {[
                t('table.server'),
                t('table.source'),
                t('table.last'),
                t('table.status'),
                t('table.size'),
                t('table.items'),
                t('table.destinations'),
              ].map((h, i, arr) => (
                <th
                  key={i}
                  className={`text-left font-medium px-3 py-2.5 border-b border-white/10 ${
                    i < arr.length - 1 ? 'border-r border-white/[0.06]' : ''
                  }`}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {matrix?.rows.map((r) => (
              <BackupRowReal key={r.serverId} row={r} />
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

function BackupRowReal({ row }: { row: BackupMatrixResponse['rows'][number] }) {
  const { t } = useTranslation('backups');
  const STATUS_LABEL: Record<string, string> = {
    ok: t('status_label.ok'),
    partial: t('status_label.partial'),
    fail: t('status_label.fail'),
    late: t('status_label.late'),
    unknown: t('status_label.unknown'),
  };
  const status = row.lastStatus;
  const statusCls =
    status === 'ok'
      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
      : status === 'late'
        ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-200'
        : status === 'partial'
          ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
          : status === 'fail'
            ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
            : 'border-zinc-500/30 bg-white/[.03] text-zinc-300';
  const navigate = () => {
    const path = `/servers/${row.serverId}`;
    window.history.pushState({}, '', path);
    window.dispatchEvent(new PopStateEvent('popstate'));
  };
  const sizeStr = row.lastSizeBytes != null ? formatBytes(row.lastSizeBytes) : '—';
  const cellCls = 'px-3 py-2 border-b border-white/[0.06]';
  const cellSepCls = `${cellCls} border-r border-white/[0.06]`;
  return (
    <tr
      onClick={navigate}
      className={`cursor-pointer hover:bg-white/[.025] ${
        status === 'fail' ? 'bg-rose-500/[.03]' : ''
      }`}
    >
      <td className={`${cellSepCls} font-mono text-zinc-200`}>
        <div className="truncate max-w-[260px]">{row.serverLabel}</div>
        <div className="text-[11px] text-zinc-500 truncate max-w-[260px]">{row.serverHostname}</div>
      </td>
      <td className={cellSepCls}>
        {row.source ? (
          <span
            className={`text-[10.5px] font-mono px-1.5 py-0.5 rounded ring-1 uppercase ${
              row.source === 'jetbackup'
                ? 'bg-violet-500/10 text-violet-200 ring-violet-500/30'
                : row.source === 'cpanel'
                  ? 'bg-orange-500/10 text-orange-200 ring-orange-500/30'
                  : row.source === 'plesk'
                    ? 'bg-cyan-500/10 text-cyan-200 ring-cyan-500/30'
                    : 'bg-white/[.04] text-zinc-300 ring-white/[.06]'
            }`}
          >
            {row.source}
          </span>
        ) : (
          <span className="text-zinc-600 text-[11px]">—</span>
        )}
      </td>
      <td className={`${cellSepCls} font-mono text-[12px] text-zinc-400`}>
        {row.lastRunDate ?? <span className="text-zinc-600">{t('table.no_collection')}</span>}
      </td>
      <td className={cellSepCls}>
        <span
          className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10.5px] font-mono uppercase tracking-wider ${statusCls}`}
        >
          {status ? STATUS_LABEL[status] ?? status : t('status_label.na')}
        </span>
      </td>
      <td className={`${cellSepCls} font-mono text-[12px] text-zinc-300 tabnum`}>{sizeStr}</td>
      <td className={`${cellSepCls} font-mono text-[12px] text-zinc-300 tabnum`}>
        {row.lastItemsCount ?? '—'}
      </td>
      <td className={`${cellCls} text-[12px] text-zinc-400`}>
        {row.destinationsCount > 0 ? (
          <span className="font-mono">
            {t('table.destinations_count', { count: row.destinationsCount })}
          </span>
        ) : (
          <span className="text-zinc-600">—</span>
        )}
      </td>
    </tr>
  );
}

function formatBytes(b: number): string {
  if (b < 1024) return `${b} B`;
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  return `${(b / 1024 ** 3).toFixed(2)} GB`;
}
