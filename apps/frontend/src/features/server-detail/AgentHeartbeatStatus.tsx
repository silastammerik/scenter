/**
 * Banner que mostra status do 1º heartbeat do agent após cadastrar o
 * servidor. Faz polling a cada 2s em /api/servers/:id até detectar
 * `agent.installed && agent.online`. Mostra:
 *   • aguardando (amarelo pulsante) — agent ainda não fez heartbeat
 *   • online (verde) — heartbeat recebido, mostra versão e idade
 *
 * Para de pollar assim que detecta online.
 */

import { useEffect, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { api } from '@/lib/api';

export function AgentHeartbeatStatus({ serverId }: { serverId: string }) {
  const [agent, setAgent] = useState<{
    installed: boolean;
    online: boolean;
    lastSeenAt: string | null;
    version: string | null;
  } | null>(null);
  const { t } = useTranslation('ops', { keyPrefix: 'heartbeat' });
  const [elapsed, setElapsed] = useState(0);
  const since = useRef(Date.now());
  const stopped = useRef(false);

  useEffect(() => {
    since.current = Date.now();
    stopped.current = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const tick = async () => {
      if (stopped.current) return;
      try {
        const dto = await api.getServer(serverId);
        setAgent(dto.agent);
        if (dto.agent.installed && dto.agent.online) {
          stopped.current = true;
          return;
        }
      } catch {
        // silencioso — segue tentando
      }
      timer = setTimeout(tick, 2000);
    };
    void tick();

    // Conta o tempo decorrido pra exibir "aguardando há Xs"
    const elapsedId = setInterval(() => {
      if (!stopped.current) {
        setElapsed(Math.floor((Date.now() - since.current) / 1000));
      }
    }, 1000);

    return () => {
      stopped.current = true;
      if (timer) clearTimeout(timer);
      clearInterval(elapsedId);
    };
  }, [serverId]);

  const online = !!agent?.installed && !!agent?.online;
  const lastSeenMs = agent?.lastSeenAt ? new Date(agent.lastSeenAt).getTime() : null;
  const ageSec = lastSeenMs ? Math.max(0, Math.floor((Date.now() - lastSeenMs) / 1000)) : null;

  if (online) {
    return (
      <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 flex items-center gap-3">
        <span className="relative inline-flex w-2.5 h-2.5">
          <span className="absolute inset-0 rounded-full bg-emerald-400 pulse-ok" />
          <span className="absolute inset-0 rounded-full bg-emerald-400" />
        </span>
        <div className="flex-1 min-w-0">
          <div className="text-[13px] text-emerald-200 font-medium">
            {t('connected')}
          </div>
          <div className="text-[11.5px] text-emerald-300/80 font-mono mt-0.5">
            {agent?.version && (
              <>
                <Trans
                  t={t}
                  i18nKey="version"
                  values={{ version: agent.version }}
                  components={{ v: <span className="text-emerald-100" /> }}
                />{' '}
                ·{' '}
              </>
            )}
            {t('last_heartbeat', { age: ageSec != null ? `${ageSec}s` : '—' })}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-md border hairline bg-white/[.02] px-3 py-2.5 flex items-center gap-3">
      <span className="relative inline-flex w-2.5 h-2.5">
        <span className="absolute inset-0 rounded-full bg-amber-400 opacity-60 animate-ping" />
        <span className="absolute inset-0 rounded-full bg-amber-400" />
      </span>
      <div className="flex-1 min-w-0">
        <div className="text-[13px] text-zinc-200 font-medium">
          {t('waiting_title')}
        </div>
        <div className="text-[11.5px] text-zinc-500 font-mono mt-0.5">
          {t('waiting_hint', { seconds: elapsed })}
        </div>
      </div>
    </div>
  );
}
