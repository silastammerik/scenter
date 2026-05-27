import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { AuthResponse, UserDTO } from '@repo/types';
import { api, onUnauthorized } from '@/lib/api';
import { clearAuth, getStoredToken, getStoredUser, storeAuth } from '@/lib/auth';

interface AuthState {
  user: UserDTO | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  /** Login via ID token do Google Identity Services (GIS). */
  loginWithGoogle: (credential: string) => Promise<void>;
  /**
   * Etapa 1 do signup: persiste o cadastro pendente + dispara email
   * com código 9 dígitos. Não autentica ainda — o front continua sem
   * user até passar pela `verifySignup`.
   */
  startSignup: (input: { name: string; workspaceName: string; email: string; password: string }) => Promise<{
    email: string;
    expiresInMinutes: number;
    codeLength: number;
  }>;
  /** Etapa 2: troca o código pelo token + user (auto-login). */
  verifySignup: (input: { email: string; code: string }) => Promise<void>;
  /** Reenvia o código (limite 3x). */
  resendSignupCode: (email: string) => Promise<{ expiresInMinutes: number; resendsRemaining: number }>;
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

  const loginWithGoogle = useCallback(async (credential: string) => {
    const resp: AuthResponse = await api.googleLogin(credential);
    storeAuth(resp);
    setUser(resp.user);
  }, []);

  const startSignup = useCallback(
    async (input: { name: string; workspaceName: string; email: string; password: string }) => {
      const r = await api.signupStart(input);
      return {
        email: r.email,
        expiresInMinutes: r.expiresInMinutes,
        codeLength: r.codeLength,
      };
    },
    [],
  );

  const verifySignup = useCallback(async (input: { email: string; code: string }) => {
    const resp: AuthResponse = await api.signupVerify(input);
    storeAuth(resp);
    setUser(resp.user);
  }, []);

  const resendSignupCode = useCallback(async (email: string) => {
    const r = await api.signupResend(email);
    return { expiresInMinutes: r.expiresInMinutes, resendsRemaining: r.resendsRemaining };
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

  return (
    <AuthCtx.Provider
      value={{ user, loading, login, loginWithGoogle, startSignup, verifySignup, resendSignupCode, logout }}
    >
      {children}
    </AuthCtx.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthCtx);
  if (!ctx) throw new Error('useAuth precisa estar dentro de AuthProvider');
  return ctx;
}
