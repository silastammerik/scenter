/**
 * Widget "Atividade recente" — feed live de eventos vindos do backend
 * (alertas abertos/resolvidos, login de root, agent online/offline,
 * 1ª coleta, etc.). Atualiza sozinho via SSE quando uma nova atividade
 * é criada no backend.
 */

import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ServerDTO } from '@repo/types';
import { Card, StatusDot } from '@/components/ui';
import { formatAge, useActivities } from '@/hooks/useServers';

export function RecentActivityFeed({
  now,
  servers,
}: {
  now: number;
  servers: ServerDTO[];
}) {
  const { t } = useTranslation('dashboard');
  const { activities, loading } = useActivities(30);

  const severityToDot = (sev: string): 'ok' | 'warn' | 'crit' | 'na' => {
    switch (sev) {
      case 'crit':
        return 'crit';
      case 'warn':
        return 'warn';
      case 'ok':
        return 'ok';
      default:
        return 'na';
    }
  };

  // Lookup id → DTO só pra mostrar o nome do server no tooltip da linha.
  const serverById = useMemo(() => {
    const m = new Map<string, ServerDTO>();
    for (const s of servers) m.set(s.id, s);
    return m;
  }, [servers]);

  return (
    <Card className="overflow-hidden h-full">
      <div className="flex items-center justify-between px-4 h-11 border-b hairline">
        <div className="flex items-center gap-2">
          <h2 className="text-[14px] font-medium">{t('home.activity.title')}</h2>
          <span className="text-[10px] font-mono text-emerald-400">{t('home.activity.live_badge')}</span>
        </div>
        <span className="text-[11px] font-mono text-zinc-500">
          {activities.length > 0 ? t('home.activity.count_events', { count: activities.length }) : ''}
        </span>
      </div>
      <div className="p-2 nice-scroll max-h-[680px] overflow-auto">
        {loading && activities.length === 0 ? (
          <div className="px-3 py-6 text-center text-[12.5px] text-zinc-500">{t('home.activity.loading')}</div>
        ) : activities.length === 0 ? (
          <div className="px-4 py-8 text-center text-[12.5px] text-zinc-500 leading-relaxed">
            {t('home.activity.empty')}
          </div>
        ) : (
          activities.map((a, i) => {
            const occurredMs = new Date(a.occurredAt).getTime();
            const srv = serverById.get(a.serverId);
            // Toda atividade vai pra sua própria página — a página decide
            // o conteúdo certo conforme kind/ruleId (processos pra
            // load_high, checklist pra security_fail, etc.).
            const handleClick = () => {
              history.pushState(null, '', `/activities/${a.id}`);
              window.dispatchEvent(new PopStateEvent('popstate'));
            };
            return (
              <button
                type="button"
                key={a.id}
                onClick={handleClick}
                className="w-full text-left relative flex gap-3 px-3 py-2.5 rounded-md transition-colors hover:bg-white/[.025] cursor-pointer"
                title={srv ? t('home.activity.row_tooltip_with_label', { label: srv.label }) : t('home.activity.row_tooltip_default')}
              >
                <div className="shrink-0 mt-1 relative">
                  <StatusDot kind={severityToDot(a.severity)} pulse={i < 1} />
                  {i < activities.length - 1 && (
                    <span className="absolute left-1/2 top-3 -translate-x-1/2 w-px h-7 bg-white/[.06]" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="text-[12.5px] text-zinc-100 truncate">{a.title}</span>
                  </div>
                  <div className="text-[11px] text-zinc-500 truncate">
                    <span className="text-zinc-400">{a.serverLabel}</span>
                    {a.detail ? ` · ${a.detail}` : ''}
                  </div>
                  <div className="text-[10.5px] font-mono text-zinc-600 mt-0.5">
                    {t('home.activity.ago_relative', { age: formatAge(occurredMs, now) })}
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </Card>
  );
}
