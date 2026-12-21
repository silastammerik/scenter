// Visão geral do sistema (admin) — estatísticas globais agregadas, read-only.
// KPIs + gráficos (donut de servidores por plano, barras de top clientes).
// Charts em SVG custom (sem lib externa). Hardcode pt-BR como as telas admin.

import { useCallback, useEffect, useState } from 'react';
import type { AdminStatsDTO } from '@repo/types';
import { api } from '@/lib/api';
import { Card, Btn } from '@/components/ui';
import { I } from '@/components/icons';
import { KpiCard } from '@/features/home/KpiCard';

function fmtDateTime(iso: string | null): string {
  if (!iso) return 'nunca';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'nunca';
  return d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

// Cor por plano (usada no donut + legenda + barras).
const PLAN_COLOR: Record<string, string> = {
  free: '#71717a', // zinc
  pro: 'var(--accent)',
  business: '#10b981', // emerald
  founder: '#a78bfa', // violet
};
function planColor(code: string): string {
  return PLAN_COLOR[code] ?? '#52525b';
}

/** Donut chart em SVG — segmentos via stroke-dasharray. */
function Donut({ data, size = 132 }: { data: { color: string; value: number }[]; size?: number }) {
  const total = data.reduce((s, d) => s + d.value, 0);
  const r = 42;
  const c = 2 * Math.PI * r;
  let acc = 0;
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} className="shrink-0">
      <circle cx="50" cy="50" r={r} fill="none" stroke="rgba(255,255,255,.06)" strokeWidth="14" />
      {total > 0 &&
        data.map((d, i) => {
          if (d.value <= 0) return null;
          const frac = d.value / total;
          const dash = `${frac * c} ${c}`;
          const offset = -acc * c;
          acc += frac;
          return (
            <circle
              key={i}
              cx="50"
              cy="50"
              r={r}
              fill="none"
              stroke={d.color}
              strokeWidth="14"
              strokeDasharray={dash}
              strokeDashoffset={offset}
              transform="rotate(-90 50 50)"
            />
          );
        })}
      <text x="50" y="47" textAnchor="middle" className="fill-zinc-100" fontSize="18" fontWeight="600">
        {total}
      </text>
      <text x="50" y="60" textAnchor="middle" className="fill-zinc-500" fontSize="7">
        servidores
      </text>
    </svg>
  );
}

export function AdminOverviewScreen() {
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
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">carregando estatísticas…</div>;
  }
  if (error || !stats) {
    return (
      <div className="p-5 max-w-[1200px]">
        <div className="rounded-md border border-rose-500/40 bg-rose-500/10 text-rose-200 px-3 py-2 text-[12.5px]">
          {error ?? 'falha ao carregar'}
        </div>
      </div>
    );
  }

  const donutData = stats.byPlan
    .filter((p) => p.servers > 0)
    .map((p) => ({ color: planColor(p.code), value: p.servers }));
  const maxCustomerServers = Math.max(1, ...stats.topCustomers.map((c) => c.servers));

  return (
    <div className="p-5 space-y-5 max-w-[1200px]">
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-[22px] font-medium tracking-tight">Visão geral do sistema</h1>
          <p className="text-[13px] text-zinc-500 mt-0.5">
            Estatísticas globais · atualizado {fmtDateTime(stats.generatedAt)}
          </p>
        </div>
        <Btn variant="ghost" size="sm" onClick={() => void load()}>
          <I.Refresh size={12} /> Atualizar
        </Btn>
      </div>

      {/* KPIs principais */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="Usuários"
          value={String(stats.users.total)}
          sub={`${stats.users.admins} admin(s) · +${stats.users.new7d} em 7d`}
        />
        <KpiCard label="Workspaces" value={String(stats.workspaces.total)} sub="tenants ativos" />
        <KpiCard
          label="Servidores"
          value={String(stats.servers.total)}
          sub={`${stats.servers.online} online · ${stats.servers.offline} offline · +${stats.servers.new7d} em 7d`}
          tone={stats.servers.offline > 0 ? 'warn' : 'neutral'}
        />
        <KpiCard
          label="CVEs abertos"
          value={String(stats.security.cveOpen)}
          sub={`${stats.security.cveCritical} crítica(s) · ${stats.security.cveKev} CISA KEV`}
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
          label="Alertas abertos"
          value={String(stats.alerts.open)}
          sub={`${stats.alerts.critical} crítico(s)`}
          tone={stats.alerts.critical > 0 ? 'crit' : stats.alerts.open > 0 ? 'warn' : 'neutral'}
        />
        <KpiCard
          label="Coleta (24h)"
          value={String(stats.collection.heartbeat24h)}
          sub={`últ. coleta: ${fmtDateTime(stats.collection.lastCollectedAt)}`}
        />
        <KpiCard label="Atividade (24h)" value={String(stats.activity.last24h)} sub="eventos no feed" />
        <KpiCard
          label="Assinaturas"
          value={String(stats.subscriptions.active)}
          sub={`${stats.subscriptions.trialing} em trial`}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Donut: servidores por plano + legenda */}
        <Card className="p-4">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-3">
            Servidores por plano
          </div>
          <div className="flex items-center gap-5">
            <Donut data={donutData} />
            <div className="flex-1 min-w-0 space-y-1.5">
              {stats.byPlan.map((p) => (
                <div key={p.code} className="flex items-center gap-2 text-[12.5px]">
                  <span
                    className="inline-block w-2.5 h-2.5 rounded-sm shrink-0"
                    style={{ background: planColor(p.code) }}
                  />
                  <span className="text-zinc-200 flex-1 truncate">{p.name}</span>
                  <span className="font-mono text-zinc-400 tabnum text-[11.5px]">
                    {p.servers} srv · {p.workspaces} ws
                  </span>
                </div>
              ))}
              {stats.byPlan.length === 0 && (
                <div className="text-zinc-500 text-[12.5px]">sem dados</div>
              )}
            </div>
          </div>
        </Card>

        {/* Top clientes por nº de servidores (barras) */}
        <Card className="p-4">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-3">
            Clientes por nº de servidores
          </div>
          <div className="space-y-2 max-h-[320px] overflow-auto nice-scroll pr-1">
            {stats.topCustomers.map((c, i) => (
              <div key={`${c.email}-${i}`} className="flex items-center gap-2.5">
                <div className="w-40 shrink-0 min-w-0">
                  <div className="text-[12px] text-zinc-200 truncate">{c.email || c.name}</div>
                  <div className="text-[10.5px] text-zinc-500 capitalize">{c.plan}</div>
                </div>
                <div className="flex-1 h-2.5 rounded-full bg-white/[.04] overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${(c.servers / maxCustomerServers) * 100}%`,
                      background: planColor(c.plan),
                    }}
                  />
                </div>
                <span className="font-mono text-[12px] text-zinc-300 tabnum w-7 text-right shrink-0">
                  {c.servers}
                </span>
              </div>
            ))}
            {stats.topCustomers.length === 0 && (
              <div className="text-center text-zinc-500 text-[12.5px] py-3">nenhum cliente</div>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
