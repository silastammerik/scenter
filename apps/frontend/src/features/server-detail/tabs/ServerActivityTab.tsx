/**
 * Aba "Atividade" do ServerDetail — mostra apenas eventos do servidor
 * em questão (alertas, root logins, 1ª coleta, etc.). Reaproveita o
 * estilo do widget da home (StatusDot + linha do tempo vertical), mas
 * omite o nome do servidor em cada linha (redundante aqui). Layout
 * fluido: `p-4` em desktop e `p-2` em mobile via responsividade
 * herdada do main; cards usam `max-w-full` para evitar overflow.
 */

import { useTranslation } from 'react-i18next';
import { Card, StatusDot } from '@/components/ui';
import { formatAge, useActivities, useNowTick } from '@/hooks/useServers';

export function ServerActivityTab({ serverPublicId }: { serverPublicId: string }) {
  const { t } = useTranslation('dashboard');
  const { activities, loading } = useActivities(50, { serverPublicId });
  const now = useNowTick();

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

  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-4 h-11 border-b hairline">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="text-[14px] font-medium truncate">{t('home.activity.title')}</h2>
          <span className="text-[10px] font-mono text-emerald-400 shrink-0">
            {t('home.activity.live_badge')}
          </span>
        </div>
        <span className="text-[11px] font-mono text-zinc-500 shrink-0">
          {activities.length > 0
            ? t('home.activity.count_events', { count: activities.length })
            : ''}
        </span>
      </div>
      <div className="p-2 nice-scroll max-h-[680px] overflow-auto">
        {loading && activities.length === 0 ? (
          <div className="px-3 py-6 text-center text-[12.5px] text-zinc-500">
            {t('home.activity.loading')}
          </div>
        ) : activities.length === 0 ? (
          <div className="px-4 py-8 text-center text-[12.5px] text-zinc-500 leading-relaxed">
            {t('home.activity.empty')}
          </div>
        ) : (
          activities.map((a, i) => {
            const occurredMs = new Date(a.occurredAt).getTime();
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
                title={t('home.activity.row_tooltip_default')}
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
                  {a.detail && (
                    <div className="text-[11px] text-zinc-500 truncate">{a.detail}</div>
                  )}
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
