import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import i18next from '@/i18n';
import { useAuth } from '@/lib/AuthContext';
import { api } from '@/lib/api';

const GIS_SRC = 'https://accounts.google.com/gsi/client';

// Cacheia a config entre montagens — Login + Signup compartilham a mesma
// resposta, evita 2 fetches.
let configCache: { enabled: boolean; clientId: string | null } | null = null;
let configPromise: Promise<{ enabled: boolean; clientId: string | null }> | null = null;
function fetchGoogleConfig() {
  if (configCache) return Promise.resolve(configCache);
  if (configPromise) return configPromise;
  configPromise = api.googleConfig().then((cfg) => {
    configCache = { enabled: cfg.enabled, clientId: cfg.enabled ? cfg.clientId : null };
    return configCache;
  });
  return configPromise;
}

/**
 * Hook utilitário pra componentes adjacentes (ex: o divisor "ou" no Login)
 * saberem se o botão Google vai aparecer e renderizarem-se em conjunto.
 * Retorna `null` enquanto carrega, `boolean` depois.
 */
export function useGoogleEnabled(): boolean | null {
  const [enabled, setEnabled] = useState<boolean | null>(
    configCache ? configCache.enabled && !!configCache.clientId : null,
  );
  useEffect(() => {
    if (enabled !== null) return;
    let cancelled = false;
    fetchGoogleConfig()
      .then((cfg) => {
        if (cancelled) return;
        setEnabled(cfg.enabled && !!cfg.clientId);
      })
      .catch(() => {
        if (cancelled) return;
        setEnabled(false);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return enabled;
}

/**
 * Carrega o script GIS uma única vez por sessão. Resolve com `true` quando
 * `window.google.accounts.id` está disponível, ou rejeita se o script
 * falhar (rede, bloqueador de anúncios, etc).
 */
let gisLoadPromise: Promise<void> | null = null;
function loadGis(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error(i18next.t('auth:google.window_unavailable')));
  if (window.google?.accounts?.id) return Promise.resolve();
  if (gisLoadPromise) return gisLoadPromise;
  gisLoadPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SRC}"]`);
    const script = existing ?? document.createElement('script');
    script.src = GIS_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisLoadPromise = null;
      reject(new Error(i18next.t('auth:google.load_failed')));
    };
    if (!existing) document.head.appendChild(script);
  });
  return gisLoadPromise;
}

interface Props {
  onError?: (msg: string) => void;
  /** "signin_with" no login, "signup_with" no signup. */
  text?: 'signin_with' | 'signup_with' | 'continue_with';
}

/**
 * Detecta tema ativo via classe `dark` no `<html>` e re-renderiza quando
 * o usuário troca tema (preferences.ts manipula essa classe).
 */
function useIsDark(): boolean {
  const [isDark, setIsDark] = useState(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark'),
  );
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const html = document.documentElement;
    const obs = new MutationObserver(() => {
      setIsDark(html.classList.contains('dark'));
    });
    obs.observe(html, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);
  return isDark;
}

export function GoogleSignInButton({ onError, text = 'continue_with' }: Props) {
  const { i18n } = useTranslation('auth');
  const { loginWithGoogle } = useAuth();
  const ref = useRef<HTMLDivElement>(null);
  const [clientId, setClientId] = useState<string | null>(null);
  const [configLoaded, setConfigLoaded] = useState(false);
  const isDark = useIsDark();

  // 1) Busca config do backend uma vez (cache compartilhado). Se desativado
  //    ou sem clientId, esconde o botão silenciosamente.
  useEffect(() => {
    let cancelled = false;
    fetchGoogleConfig()
      .then((cfg) => {
        if (cancelled) return;
        setClientId(cfg.enabled ? cfg.clientId : null);
        setConfigLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        setConfigLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 2) Quando temos clientId, carrega GIS e renderiza o botão.
  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;
    loadGis()
      .then(() => {
        if (cancelled || !ref.current || !window.google) return;
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: (resp) => {
            if (!resp.credential) return;
            loginWithGoogle(resp.credential).catch((err: unknown) => {
              const msg = err instanceof Error ? err.message : String(err);
              onError?.(msg);
            });
          },
        });
        // Limpa render anterior pra suportar troca de tema sem flicker
        // duplicado.
        ref.current.innerHTML = '';
        window.google.accounts.id.renderButton(ref.current, {
          type: 'standard',
          // Tema escuro → botão preto preenchido. Tema claro → outline
          // branco com borda, que é o que o Google recomenda pra fundos
          // claros (filled_blue chama atenção demais num form de login).
          theme: isDark ? 'filled_black' : 'outline',
          size: 'large',
          text,
          shape: 'rectangular',
          logo_alignment: 'left',
          width: 320,
          locale: i18n.language || 'pt-BR',
        });
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        onError?.(msg);
      });
    return () => {
      cancelled = true;
    };
  }, [clientId, i18n.language, isDark, loginWithGoogle, onError, text]);

  // Antes do config carregar, reserva o espaço pra não dar layout shift.
  // Quando carregado e desativado, retorna null (botão escondido).
  if (!configLoaded) {
    return <div style={{ minHeight: 40 }} />;
  }
  if (!clientId) return null;

  return (
    <div className="flex justify-center">
      <div ref={ref} style={{ minHeight: 40 }} />
    </div>
  );
}
