// Visão geral do sistema (admin) — estatísticas globais agregadas, read-only.
// KPIs + gráfico de barras com os workspaces que têm mais servidores.
// Charts em SVG custom (sem lib externa). Hardcode pt-BR como as telas admin.

import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AdminStatsDTO } from '@repo/types';
import { api } from '@/lib/api';
import { fmtDateTime as fmtIntlDateTime } from '@/lib/intl';
import { Card, Btn } from '@/components/ui';
import { I } from '@/components/icons';
import { KpiCard } from '@/features/home/KpiCard';

function fmtDateTime(iso: string | null, never: string): string {
  if (!iso) return never;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return never;
  return fmtIntlDateTime(d, { dateStyle: 'short', timeStyle: 'short' });
}

export function AdminOverviewScreen() {
  const { t } = useTranslation('admin-ops', { keyPrefix: 'overview' });
  const [stats, setStats] = useState<AdminStatsDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setStats(await api.getAdminStats());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">{t('loading')}</div>;
  }
  if (error || !stats) {
    return (
      <div className="p-5 max-w-[1200px]">
        <div className="rounded-md border border-rose-500/40 bg-rose-500/10 text-rose-200 px-3 py-2 text-[12.5px]">
          {error ?? t('load_failed')}
        </div>
      </div>
    );
  }

  const maxCustomerServers = Math.max(1, ...stats.topCustomers.map((c) => c.servers));

  return (
    <div className="p-5 space-y-5 max-w-[1200px]">
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-[22px] font-medium tracking-tight">{t('title')}</h1>
          <p className="text-[13px] text-zinc-500 mt-0.5">
            {t('subtitle', { date: fmtDateTime(stats.generatedAt, t('never')) })}
          </p>
        </div>
        <Btn variant="ghost" size="sm" onClick={() => void load()}>
          <I.Refresh size={12} /> {t('refresh')}
        </Btn>
      </div>

      {/* KPIs principais */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label={t('kpi.users')}
          value={String(stats.users.total)}
          sub={t('kpi.users_sub', { admins: stats.users.admins, new_7d: stats.users.new7d })}
        />
        <KpiCard label="Workspaces" value={String(stats.workspaces.total)} sub={t('kpi.workspaces_sub')} />
        <KpiCard
          label={t('kpi.servers')}
          value={String(stats.servers.total)}
          sub={t('kpi.servers_sub', {
            online: stats.servers.online,
            offline: stats.servers.offline,
            new_7d: stats.servers.new7d,
          })}
          tone={stats.servers.offline > 0 ? 'warn' : 'neutral'}
        />
        <KpiCard
          label={t('kpi.cves_open')}
          value={String(stats.security.cveOpen)}
          sub={t('kpi.cves_sub', { critical: stats.security.cveCritical, kev: stats.security.cveKev })}
          tone={
            stats.security.cveKev > 0
              ? 'kev'
              : stats.security.cveCritical > 0
                ? 'crit'
                : stats.security.cveOpen > 0
                  ? 'warn'
                  : 'neutral'
          }
        />
        <KpiCard
          label={t('kpi.alerts_open')}
          value={String(stats.alerts.open)}
          sub={t('kpi.alerts_sub', { critical: stats.alerts.critical })}
          tone={stats.alerts.critical > 0 ? 'crit' : stats.alerts.open > 0 ? 'warn' : 'neutral'}
        />
        <KpiCard
          label={t('kpi.collection')}
          value={String(stats.collection.heartbeat24h)}
          sub={t('kpi.collection_sub', {
            date: fmtDateTime(stats.collection.lastCollectedAt, t('never')),
          })}
        />
        <KpiCard label={t('kpi.activity')} value={String(stats.activity.last24h)} sub={t('kpi.activity_sub')} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Top clientes por nº de servidores (barras) */}
        <Card className="p-4">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-3">
            {t('customers_by_servers')}
          </div>
          <div className="space-y-2 max-h-[320px] overflow-auto nice-scroll pr-1">
            {stats.topCustomers.map((c, i) => (
              <div key={`${c.email}-${i}`} className="flex items-center gap-2.5">
                <div className="w-40 shrink-0 min-w-0">
                  <div className="text-[12px] text-zinc-200 truncate">{c.email || c.name}</div>
                </div>
                <div className="flex-1 h-2.5 rounded-full bg-white/[.04] overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${(c.servers / maxCustomerServers) * 100}%`,
                      background: 'var(--accent)',
                    }}
                  />
                </div>
                <span className="font-mono text-[12px] text-zinc-300 tabnum w-7 text-right shrink-0">
                  {c.servers}
                </span>
              </div>
            ))}
            {stats.topCustomers.length === 0 && (
              <div className="text-center text-zinc-500 text-[12.5px] py-3">{t('no_customers')}</div>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
