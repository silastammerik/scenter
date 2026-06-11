// Visão geral do sistema (admin) — estatísticas globais agregadas, read-only.
// Cards de KPI (usuários, servidores, segurança da frota…) + distribuição por
// plano e por versão do agente. Hardcode pt-BR como as demais telas admin.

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

  const maxAgentCount = Math.max(1, ...stats.agentVersions.map((v) => v.count));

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
        <KpiCard
          label="Workspaces"
          value={String(stats.workspaces.total)}
          sub="tenants ativos"
        />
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
        <KpiCard
          label="Atividade (24h)"
          value={String(stats.activity.last24h)}
          sub="eventos no feed"
        />
        <KpiCard
          label="Assinaturas"
          value={String(stats.subscriptions.active)}
          sub={`${stats.subscriptions.trialing} em trial`}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Distribuição por plano */}
        <Card className="p-4">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-3">Por plano</div>
          <table className="w-full text-[12.5px]">
            <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500">
              <tr>
                <th className="text-left font-medium pb-2">Plano</th>
                <th className="text-right font-medium pb-2">Workspaces</th>
                <th className="text-right font-medium pb-2">Servidores</th>
              </tr>
            </thead>
            <tbody>
              {stats.byPlan.map((p) => (
                <tr key={p.code} className="border-t hairline">
                  <td className="py-1.5 text-zinc-200">{p.name}</td>
                  <td className="py-1.5 text-right font-mono text-zinc-300 tabnum">{p.workspaces}</td>
                  <td className="py-1.5 text-right font-mono text-zinc-300 tabnum">{p.servers}</td>
                </tr>
              ))}
              {stats.byPlan.length === 0 && (
                <tr>
                  <td colSpan={3} className="py-4 text-center text-zinc-500">sem dados</td>
                </tr>
              )}
            </tbody>
          </table>
        </Card>

        {/* Distribuição por versão do agente (rollout) */}
        <Card className="p-4">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-3">Versão do agente</div>
          <div className="space-y-2">
            {stats.agentVersions.map((v) => (
              <div key={v.version} className="flex items-center gap-2.5">
                <span className="font-mono text-[12px] text-zinc-300 w-20 shrink-0">{v.version}</span>
                <div className="flex-1 h-2 rounded-full bg-white/[.04] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[color:var(--accent)]"
                    style={{ width: `${(v.count / maxAgentCount) * 100}%` }}
                  />
                </div>
                <span className="font-mono text-[11.5px] text-zinc-400 tabnum w-8 text-right shrink-0">
                  {v.count}
                </span>
              </div>
            ))}
            {stats.agentVersions.length === 0 && (
              <div className="text-center text-zinc-500 text-[12.5px] py-3">nenhum agente reportando</div>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
