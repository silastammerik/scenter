import { useCallback, useEffect, useRef, useState } from 'react';
import type { ServerDTO } from '@repo/types';
import { api } from '@/lib/api';
import { getStoredToken } from '@/lib/auth';

interface UseServersResult {
  servers: ServerDTO[];
  loading: boolean;
  error: string | null;
  lastUpdated: number | null;
  /** True while the SSE channel is connected. False = polling fallback. */
  liveConnected: boolean;
  reload: () => Promise<void>;
}

// SSE base — same resolution as agentInstallCommand.
const API_BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');

function eventsUrl(token: string): string {
  let base = API_BASE;
  if (!base && typeof location !== 'undefined') {
    const onScenterCloud = /^(?:[a-z0-9-]+\.)?scenter\.cloud$/i.test(location.hostname);
    base = onScenterCloud ? 'https://api.scenter.cloud' : location.origin;
  }
  return `${base}/api/events?token=${encodeURIComponent(token)}`;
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
    const token = getStoredToken();
    if (!token) return;
    const es = new EventSource(eventsUrl(token));
    es.onopen = () => setLiveConnected(true);
    es.onerror = () => {
      // EventSource auto-reconnects in the background. We just flip the
      // indicator to "not connected"; reload polling kicks in.
      setLiveConnected(false);
    };
    es.addEventListener('snapshot:created', () => {
      scheduleReload();
    });
    es.addEventListener('server:created', () => scheduleReload(0));
    es.addEventListener('server:updated', () => scheduleReload(0));
    es.addEventListener('server:deleted', () => scheduleReload(0));
    // Refetch on focus / visibility regain too — covers laptop sleep / wifi switch.
    const onFocus = () => void reload();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reload();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      es.close();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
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
      void reload();
    }, fallbackPollMs);
    return () => clearInterval(id);
  }, [reload, fallbackPollMs]);

  return { servers, loading, error, lastUpdated, liveConnected, reload };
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
  if (epochMs == null) return 'nunca';
  const sec = Math.max(0, Math.floor((now - epochMs) / 1000));
  if (sec < 5) return 'agora';
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h`;
  return `${Math.floor(sec / 86400)}d`;
}
