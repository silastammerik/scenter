/**
 * Painel consolidado de segurança — agrega alertas dos ruleIds
 * `security_fail` / `security_warn` (já populados pelo threshold engine
 * a cada heartbeat) e mostra por servidor. Sem fetch extra: usa a
 * mesma stream de alertas via SSE que o resto da home.
 */

import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { AlertDTO, ServerDTO } from '@repo/types';
import { Card } from '@/components/ui';
import { formatAge, useNowTick } from '@/hooks/useServers';

export function SecurityOverviewPanel({
  servers,
  alerts,
  onOpenServer,
}: {
  servers: ServerDTO[];
  alerts: AlertDTO[];
  onOpenServer: (dto: ServerDTO) => void;
}) {
  const { t } = useTranslation('ops');
  const now = useNowTick();
  const secAlerts = useMemo(
    () => alerts.filter((a) => a.ruleId === 'security_fail' || a.ruleId === 'security_warn'),
    [alerts],
  );
  const byServer = useMemo(() => {
    const m = new Map<string, AlertDTO[]>();
    for (const a of secAlerts) {
      const arr = m.get(a.serverId) ?? [];
      arr.push(a);
      m.set(a.serverId, arr);
    }
    return m;
  }, [secAlerts]);
  const failServers = useMemo(
    () => servers.filter((s) => (byServer.get(s.id) ?? []).some((a) => a.severity === 'critical')),
    [servers, byServer],
  );
  const warnServers = useMemo(
    () =>
      servers.filter((s) => {
        const arr = byServer.get(s.id) ?? [];
        return arr.length > 0 && !arr.some((a) => a.severity === 'critical');
      }),
    [servers, byServer],
  );
  const okCount = servers.length - failServers.length - warnServers.length;
  const rows = [...failServers, ...warnServers];

  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between px-4 h-11 border-b hairline">
        <div className="flex items-center gap-3">
          <h2 className="text-[14px] font-medium">{t('security_overview.title')}</h2>
          <span className="text-[10px] font-mono text-emerald-400">{t('security_overview.live')}</span>
        </div>
        <div className="flex items-center gap-3 text-[11px] font-mono">
          <span className="inline-flex items-center gap-1.5 text-zinc-400">
            <span className="w-2 h-2 rounded-full bg-rose-500" />
            {t('severity.crit')} <span className="text-zinc-100 tabnum">{failServers.length}</span>
          </span>
          <span className="inline-flex items-center gap-1.5 text-zinc-400">
            <span className="w-2 h-2 rounded-full bg-amber-500" />
            {t('severity.warn')} <span className="text-zinc-100 tabnum">{warnServers.length}</span>
          </span>
          <span className="inline-flex items-center gap-1.5 text-zinc-400">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            {t('severity.ok')} <span className="text-zinc-100 tabnum">{okCount}</span>
          </span>
        </div>
      </div>
      {rows.length === 0 ? (
        <div className="px-4 py-6 text-center text-[12.5px] text-zinc-500">
          {servers.length === 0
            ? t('security_overview.no_servers')
            : t('security_overview.all_ok')}
        </div>
      ) : (
        <div className="divide-y hairline">
          {rows.slice(0, 8).map((s) => {
            const arr = byServer.get(s.id) ?? [];
            const crit = arr.filter((a) => a.severity === 'critical');
            const warn = arr.filter((a) => a.severity === 'warning');
            const sev = crit.length > 0 ? 'critical' : 'warning';
            const dot = sev === 'critical' ? 'bg-rose-500' : 'bg-amber-500';
            const oldest = arr.reduce<number | null>((acc, a) => {
              const t = new Date(a.triggeredAt).getTime();
              return acc == null || t < acc ? t : acc;
            }, null);
            const headline = (crit[0] ?? warn[0])?.message ?? '';
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => onOpenServer(s)}
                className="w-full text-left px-4 py-2.5 hover:bg-white/[.025] transition-colors flex items-center gap-3"
              >
                <span className={`shrink-0 w-2 h-2 rounded-full ${dot}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="font-mono text-[12.5px] truncate">{s.label}</span>
                    {crit.length > 0 && (
                      <span className="text-[10.5px] font-mono text-rose-400 tabnum shrink-0">
                        {t('security_overview.crit_count', { count: crit.length })}
                      </span>
                    )}
                    {warn.length > 0 && (
                      <span className="text-[10.5px] font-mono text-amber-400 tabnum shrink-0">
                        {t('security_overview.warn_count', { count: warn.length })}
                      </span>
                    )}
                  </div>
                  <div className="text-[11.5px] text-zinc-500 truncate">{headline}</div>
                </div>
                <span className="text-[10.5px] font-mono text-zinc-500 tabnum shrink-0">
                  {t('common.ago', { age: formatAge(oldest, now) })}
                </span>
              </button>
            );
          })}
          {rows.length > 8 && (
            <div className="px-4 py-2 text-[11.5px] text-zinc-500 text-center">
              {t('security_overview.more', { count: rows.length - 8 })}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
