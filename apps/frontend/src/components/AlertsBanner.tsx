/**
 * Banner de alertas ativos no topo do ServerDetail. Lista compacta —
 * ícone de severity + título + valor encontrado + idade.
 *
 * Ordenação: critical primeiro, depois warning, depois info. Dentro de cada
 * grupo, mais recente primeiro. Tom da borda dita pelo pior nível ativo.
 */

import { useTranslation } from 'react-i18next';
import type { AlertDTO } from '@repo/types';
import { Card } from '@/components/ui';
import { formatAge, useNowTick } from '@/hooks/useServers';

export function AlertsBanner({ alerts }: { alerts: AlertDTO[] }) {
  const { t: tAlertsBanner } = useTranslation('server', { keyPrefix: 'alerts_banner' });
  const order: AlertDTO['severity'][] = ['critical', 'warning', 'info'];
  // `agent_offline` é prioridade absoluta — servidor sem heartbeat é blind
  // spot total, todos os outros sintomas viram stale. Sobe pra topo do
  // banner mesmo entre criticals, antes de qualquer outra regra.
  const priority = (a: AlertDTO): number =>
    a.ruleId === 'agent_offline' ? -1 : order.indexOf(a.severity);
  const sorted = [...alerts].sort((a, b) => {
    const pr = priority(a) - priority(b);
    if (pr !== 0) return pr;
    return new Date(b.triggeredAt).getTime() - new Date(a.triggeredAt).getTime();
  });
  const counts = {
    critical: alerts.filter((a) => a.severity === 'critical').length,
    warning: alerts.filter((a) => a.severity === 'warning').length,
    info: alerts.filter((a) => a.severity === 'info').length,
  };
  const now = useNowTick(60_000);
  // Tom dominante dita borda do banner — critical > warning > info.
  const tone =
    counts.critical > 0 ? 'critical' : counts.warning > 0 ? 'warning' : 'info';
  const toneClass =
    tone === 'critical'
      ? 'border-rose-500/30 bg-rose-500/[.07]'
      : tone === 'warning'
        ? 'border-amber-500/30 bg-amber-500/[.07]'
        : 'border-zinc-500/30 bg-white/[.02]';
  return (
    <Card className={`p-0 overflow-hidden border ${toneClass}`}>
      <div className="px-4 h-11 flex items-center justify-between border-b hairline">
        <div className="flex items-center gap-3">
          <h2 className="text-[14px] font-medium">
            {tAlertsBanner('active', { count: alerts.length })}
          </h2>
          <div className="flex items-center gap-2 text-[11.5px] font-mono">
            {counts.critical > 0 && (
              <span className="text-rose-300">🔴 {counts.critical}</span>
            )}
            {counts.warning > 0 && (
              <span className="text-amber-300">🟡 {counts.warning}</span>
            )}
            {counts.info > 0 && <span className="text-zinc-400">🔵 {counts.info}</span>}
          </div>
        </div>
      </div>
      <ul className="divide-y hairline">
        {sorted.map((a) => {
          const triggeredMs = new Date(a.triggeredAt).getTime();
          const isOffline = a.ruleId === 'agent_offline';
          const icon =
            a.severity === 'critical' ? '🔴' : a.severity === 'warning' ? '🟡' : '🔵';
          const titleTone =
            a.severity === 'critical'
              ? 'text-rose-200'
              : a.severity === 'warning'
                ? 'text-amber-200'
                : 'text-zinc-200';
          return (
            <li
              key={a.id}
              className={`px-4 py-2.5 flex items-start gap-3 ${
                isOffline ? 'bg-rose-500/[.09] border-l-2 border-l-rose-500' : ''
              }`}
            >
              <span className="text-[14px] mt-0.5">{icon}</span>
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline justify-between gap-3 flex-wrap">
                  <span className={`text-[13px] font-medium ${titleTone}`}>
                    {a.title}
                  </span>
                  <span className="text-[11px] text-zinc-500 font-mono whitespace-nowrap">
                    {tAlertsBanner('row_active_for', { age: formatAge(triggeredMs, now) })}
                  </span>
                </div>
                <p className="text-[12px] text-zinc-400 mt-0.5 leading-snug">
                  {a.message}
                </p>
                {a.found && (
                  <div className="mt-1 text-[11px] text-zinc-500 font-mono">
                    {tAlertsBanner('row_value_label')} <span className="text-zinc-300">{a.found}</span>
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
