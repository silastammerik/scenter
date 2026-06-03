import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { AuthResponse, UserDTO } from '@repo/types';
import { api, onUnauthorized } from '@/lib/api';
import { clearAuth, getStoredUser, storeAuth } from '@/lib/auth';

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
  /**
   * Encerra todas as sessões deste usuário (este dispositivo e outros).
   * Resolve quando o servidor confirmou. Front cai pra tela de login.
   */
  logoutAll: () => Promise<void>;
}

const AuthCtx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  // Optimistic boot: trust the cached user immediately, then call /me to
  // confirm. Se /me falhar, o 401 handler limpa o estado.
  //
  // Fase B: a fonte real de verdade da sessão é o cookie HttpOnly
  // (browser cuida sozinho). Mantemos o cache do user em localStorage
  // só pra evitar o flash de tela vazia no boot — sem o cache, antes
  // do /me responder o usuário veria a landing por 100-500ms.
  const [user, setUser] = useState<UserDTO | null>(() => getStoredUser());
  // Sempre considera "loading" no boot pra dar chance ao /me/refresh
  // confirmar o cookie. Cookies HttpOnly não dá pra "checar" do JS;
  // a única forma de saber é tentar uma chamada autenticada.
  const [loading, setLoading] = useState<boolean>(true);

  // Wire 401 handler so any failed authenticated call wipes the session.
  useEffect(() => {
    return onUnauthorized(() => {
      setUser(null);
      setLoading(false);
    });
  }, []);

  // Boot: chama /me. Se 401, o request() em api.ts já tenta /refresh
  // automaticamente antes de jogar pro onUnauthorized — então aqui não
  // precisamos de lógica especial. Se voltar user, ele é confiável.
  useEffect(() => {
    let cancelled = false;
    void api
      .me()
      .then((u) => {
        if (cancelled) return;
        setUser(u);
        // NOTA: não atualizo o token no cache aqui — o SSE (EventSource)
        // ainda usa getStoredToken() pra montar a query string. Sobrescrever
        // com '' quebraria o stream. O token legado segue válido até expirar.
      })
      .catch(() => {
        // 401 → onUnauthorized já zerou. Outros erros (network etc):
        // mantém user do cache mas marca loading=false pra app não travar.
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

  const logoutAll = useCallback(async () => {
    try {
      await api.logoutAll();
    } catch {
      // best-effort: mesmo se o servidor der erro, derruba local
    }
    clearAuth();
    setUser(null);
  }, []);

  return (
    <AuthCtx.Provider
      value={{ user, loading, login, loginWithGoogle, startSignup, verifySignup, resendSignupCode, logout, logoutAll }}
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
