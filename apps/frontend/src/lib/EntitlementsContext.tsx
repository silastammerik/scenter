/**
 * Provider que carrega + cacheia o `EntitlementsDTO` do workspace logado.
 *
 * Estratégia:
 *   • Carrega no mount + a cada mudança de user (login/logout).
 *   • Re-fetcha em foco de janela e a cada 5min (TTL alinhado com o cache
 *     server-side, que é 60s — esse polling é só pra refletir promoção
 *     de plano feita em outra aba, sem o user precisar dar F5).
 *   • Exporta helper `has(code, serverId?)` que respeita wildcard `*`.
 *
 * `loading` é true só na primeira carga; refetches mantêm o último
 * snapshot pra evitar piscar UI.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { EntitlementsDTO } from '@repo/types';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';

interface EntitlementsState {
  data: EntitlementsDTO | null;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
  /** Checa feature do plano + (opcional) addons no servidor. */
  has: (code: string, serverId?: string) => boolean;
  /** Limite de servers do plano (null = ilimitado). */
  serverLimit: number | null;
  /** Status efetivo da subscription. */
  status: EntitlementsDTO['status'] | 'loading';
}

const Ctx = createContext<EntitlementsState | null>(null);

const REFETCH_INTERVAL_MS = 5 * 60 * 1000;

export function EntitlementsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [data, setData] = useState<EntitlementsDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const intervalRef = useRef<number | null>(null);

  const reload = useCallback(async () => {
    if (!user) {
      setData(null);
      setLoading(false);
      return;
    }
    try {
      const ent = await api.myEntitlements();
      setData(ent);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setData(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    void reload();
    // Refetch periódico + ao voltar foco — barato e mantém a UI honesta.
    const onFocus = () => void reload();
    window.addEventListener('focus', onFocus);
    intervalRef.current = window.setInterval(() => void reload(), REFETCH_INTERVAL_MS);
    return () => {
      window.removeEventListener('focus', onFocus);
      if (intervalRef.current) {
        window.clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [user, reload]);

  const has = useCallback(
    (code: string, serverId?: string): boolean => {
      if (!data) return false;
      if (data.features.includes('*')) return true;
      if (data.features.includes(code)) return true;
      if (serverId != null) {
        const list = data.addonsByServer[serverId] ?? [];
        if (list.includes(code)) return true;
      }
      return false;
    },
    [data],
  );

  const value = useMemo<EntitlementsState>(
    () => ({
      data,
      loading,
      error,
      reload,
      has,
      serverLimit: data?.plan.maxServers ?? null,
      status: data ? data.status : 'loading',
    }),
    [data, loading, error, reload, has],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useEntitlements(): EntitlementsState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useEntitlements precisa do EntitlementsProvider');
  return v;
}
