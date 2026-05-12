import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { AuthResponse, UserDTO } from '@repo/types';
import { api, onUnauthorized } from '@/lib/api';
import { clearAuth, getStoredToken, getStoredUser, storeAuth } from '@/lib/auth';

interface AuthState {
  user: UserDTO | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthCtx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  // Optimistic boot: trust the cached user immediately, then call /me to
  // confirm. If /me fails, the 401 handler clears state.
  const [user, setUser] = useState<UserDTO | null>(() => getStoredUser());
  const [loading, setLoading] = useState<boolean>(() => !!getStoredToken());

  // Wire 401 handler so any failed authenticated call wipes the session.
  useEffect(() => {
    return onUnauthorized(() => {
      setUser(null);
      setLoading(false);
    });
  }, []);

  // Validate cached token once on mount.
  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    void api
      .me()
      .then((u) => {
        if (cancelled) return;
        setUser(u);
        // Refresh stored user so localStorage and server agree.
        const stored = getStoredUser();
        if (stored && stored.id === u.id) {
          storeAuth({ token, user: u });
        }
      })
      .catch(() => {
        // Already handled by onUnauthorized → state cleared.
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const resp: AuthResponse = await api.login({ email, password });
    storeAuth(resp);
    setUser(resp.user);
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // Logout is best-effort. Even if the server call fails (e.g. token
      // expired), wipe local state.
    }
    clearAuth();
    setUser(null);
  }, []);

  return <AuthCtx.Provider value={{ user, loading, login, logout }}>{children}</AuthCtx.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthCtx);
  if (!ctx) throw new Error('useAuth precisa estar dentro de AuthProvider');
  return ctx;
}
