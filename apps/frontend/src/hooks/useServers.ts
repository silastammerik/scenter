import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActivityDTO, AlertDTO, SecurityFindingsSummary, ServerDTO } from '@repo/types';
import i18n from '@/i18n';
import { api } from '@/lib/api';
import { subscribeLive } from '@/lib/liveEvents';
import { isRefreshPaused, onRefreshResume } from '@/lib/refreshGuard';

interface UseServersResult {
  servers: ServerDTO[];
  loading: boolean;
  error: string | null;
  lastUpdated: number | null;
  /** True while the SSE channel is connected. False = polling fallback. */
  liveConnected: boolean;
  reload: () => Promise<void>;
}

/** Textos que o backend traduz (alertas, atividades): recarrega ao trocar o idioma. */
function onLanguageChange(cb: () => void): () => void {
  i18n.on('languageChanged', cb);
  return () => i18n.off('languageChanged', cb);
}

/**
 * Subscribes to the SSE event stream and reloads the server list whenever
 * `snapshot:created` arrives. Falls back to a long-interval poll if the
 * stream can't be established (offline, proxy issues, etc).
 */
export function useServers(fallbackPollMs: number = 30_000): UseServersResult {
  const [servers, setServers] = useState<ServerDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [liveConnected, setLiveConnected] = useState(false);
  const inFlight = useRef(false);
  // Coalesce bursts of events into a single fetch (many servers ticking at
  // once would otherwise spam /api/servers).
  const reloadDebounceTimer = useRef<number | null>(null);
  // Auto-refresh adiado porque havia modal aberto. Flushado ao fechar o último
  // modal — assim um pop-up (ex.: "Como consertar") não some no meio do uso.
  const pendingReload = useRef(false);

  const reload = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const data = await api.listServers();
      setServers(data);
      setError(null);
      setLastUpdated(Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
      inFlight.current = false;
    }
  }, []);

  const scheduleReload = useCallback(
    (delayMs: number = 150) => {
      // Modal aberto → adia (não troca o dto e re-renderiza por baixo do user).
      if (isRefreshPaused()) {
        pendingReload.current = true;
        return;
      }
      if (reloadDebounceTimer.current != null) return;
      reloadDebounceTimer.current = window.setTimeout(() => {
        reloadDebounceTimer.current = null;
        void reload();
      }, delayMs);
    },
    [reload],
  );

  // First load + SSE subscription
  useEffect(() => {
    void reload();
    const unsubLive = subscribeLive(
      {
        'snapshot:created': () => scheduleReload(),
        'server:created': () => scheduleReload(0),
        'server:updated': () => scheduleReload(0),
        'server:deleted': () => scheduleReload(0),
      },
      // Sem conexão ao vivo o indicador muda e o polling cobre.
      setLiveConnected,
    );
    // Refetch on focus / visibility regain too — covers laptop sleep / wifi switch.
    // Também respeita o guard de modal: adia em vez de re-renderizar por baixo.
    const onFocus = () => {
      if (isRefreshPaused()) {
        pendingReload.current = true;
        return;
      }
      void reload();
    };
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (isRefreshPaused()) {
        pendingReload.current = true;
        return;
      }
      void reload();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    // Quando o último modal fecha, faz UM reload se ficou algo pendente.
    const unsubResume = onRefreshResume(() => {
      if (pendingReload.current) {
        pendingReload.current = false;
        void reload();
      }
    });
    return () => {
      unsubLive();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
      unsubResume();
      if (reloadDebounceTimer.current != null) {
        clearTimeout(reloadDebounceTimer.current);
        reloadDebounceTimer.current = null;
      }
      setLiveConnected(false);
    };
  }, [reload, scheduleReload]);

  // Fallback polling — long interval. Stays on even while SSE is connected
  // as a safety net for bus restarts / dropped events.
  useEffect(() => {
    const id = setInterval(() => {
      // Modal aberto → adia o poll; flush acontece no resume.
      if (isRefreshPaused()) {
        pendingReload.current = true;
        return;
      }
      void reload();
    }, fallbackPollMs);
    return () => clearInterval(id);
  }, [reload, fallbackPollMs]);

  return { servers, loading, error, lastUpdated, liveConnected, reload };
}

/**
 * Lista de alertas ativos (todos os servidores). Se inscreve em
 * `alerts:changed` via SSE pra atualizar quando heartbeat dispara reconcile.
 */
export function useAlerts(): {
  alerts: AlertDTO[];
  loading: boolean;
  reload: () => Promise<void>;
} {
  const [alerts, setAlerts] = useState<AlertDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const inFlight = useRef(false);

  const reload = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const data = await api.listAlerts(false);
      setAlerts(data);
    } catch {
      // silencioso — alertas são complementares, não bloqueantes
    } finally {
      setLoading(false);
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    void reload();
    const debounceTimer = { current: null as number | null };
    const schedule = () => {
      if (debounceTimer.current != null) return;
      debounceTimer.current = window.setTimeout(() => {
        debounceTimer.current = null;
        void reload();
      }, 300);
    };
    // Snapshot novo também pode mudar alertas (regra disco/ram/load reavalia
    // em todo heartbeat). Recarrega com debounce maior pra coalescer N
    // servidores tickando juntos.
    const unsubLive = subscribeLive({ 'alerts:changed': schedule, 'snapshot:created': schedule });
    const unsubLanguage = onLanguageChange(() => void reload());
    return () => {
      unsubLive();
      unsubLanguage();
      if (debounceTimer.current != null) clearTimeout(debounceTimer.current);
    };
  }, [reload]);

  return { alerts, loading, reload };
}

/**
 * Resumo de SecurityFindings (workspace) — usado pelo KPI da home.
 * Recarrega em `snapshot:created` (matcher pode ter rodado async).
 * Polling fallback de 60s. Não bloqueia outros loadings.
 */
export function useFindingsSummary(): {
  summary: SecurityFindingsSummary | null;
  loading: boolean;
} {
  const [summary, setSummary] = useState<SecurityFindingsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const inFlight = useRef(false);

  const reload = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const data = await api.findingsSummary();
      setSummary(data);
    } catch {
      // silencioso: o resumo fica null e a UI mostra o estado vazio
    } finally {
      setLoading(false);
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    void reload();
    const debounceTimer = { current: null as number | null };
    const schedule = () => {
      if (debounceTimer.current != null) return;
      debounceTimer.current = window.setTimeout(() => {
        debounceTimer.current = null;
        void reload();
      }, 500);
    };
    const unsubLive = subscribeLive({ 'snapshot:created': schedule });
    // Polling fallback (matcher do CVE sync roda em 60min — mas heartbeat
    // do agent dispara também; isso é só safety net).
    const poll = window.setInterval(() => void reload(), 60_000);
    return () => {
      unsubLive();
      window.clearInterval(poll);
      if (debounceTimer.current != null) clearTimeout(debounceTimer.current);
    };
  }, [reload]);

  return { summary, loading };
}

/**
 * Feed de atividades — últimas N entradas, atualizadas via SSE
 * (`activity:created`). Debounce de 200ms pra coalescer bursts.
 */
export function useActivities(
  limit: number = 30,
  opts: { serverPublicId?: string } = {},
): {
  activities: ActivityDTO[];
  loading: boolean;
} {
  const { serverPublicId } = opts;
  const [activities, setActivities] = useState<ActivityDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const inFlight = useRef(false);

  const reload = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const data = await api.listActivities(limit, { serverPublicId });
      setActivities(data);
    } catch {
      // silencioso — atividade é complementar
    } finally {
      setLoading(false);
      inFlight.current = false;
    }
  }, [limit, serverPublicId]);

  useEffect(() => {
    void reload();
    const debounce = { current: null as number | null };
    const schedule = () => {
      if (debounce.current != null) return;
      debounce.current = window.setTimeout(() => {
        debounce.current = null;
        void reload();
      }, 200);
    };
    const unsubLive = subscribeLive({ 'activity:created': schedule });
    const unsubLanguage = onLanguageChange(() => void reload());
    return () => {
      unsubLive();
      unsubLanguage();
      if (debounce.current != null) clearTimeout(debounce.current);
    };
  }, [reload]);

  return { activities, loading };
}

export function useNowTick(tickMs: number = 1_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), tickMs);
    return () => clearInterval(id);
  }, [tickMs]);
  return now;
}

export function formatAge(epochMs: number | null | undefined, now: number): string {
  if (epochMs == null) return i18n.t('common:time.never');
  return shortDuration(now - epochMs);
}

/** Tempo que falta até um instante futuro, já com a preposição ("em 5m"); "agora" se já venceu. */
export function formatUntil(epochMs: number, now: number): string {
  const left = epochMs - now;
  if (left < 1000) return i18n.t('common:time.now');
  return i18n.t('common:time.in', { age: shortDuration(left) });
}

function shortDuration(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h`;
  return `${Math.floor(sec / 86400)}d`;
}
