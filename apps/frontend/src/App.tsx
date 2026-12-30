import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
// Landing fica EAGER — é o first paint do host de marketing (o domínio raiz),
// onde o LCP importa. As demais páginas são code-split: só baixam quando
// o usuário entra no fluxo do app (dashboard/login/signup/install) ou na
// PoC. Isso tira o Dashboard inteiro (+admin +feature screens) do bundle
// inicial da landing.
import { Landing } from '@/pages/Landing';
import i18n, { loadAppNamespaces } from '@/i18n';
import { getActiveLocale } from '@/lib/router';
// Dashboard + namespaces i18n do app carregam JUNTOS (gated pelo Suspense) —
// garante que as traduções pesadas (server/dashboard/admin/...) estão prontas
// antes do Dashboard renderizar, sem flash de keys cruas.
const Dashboard = lazy(() =>
  Promise.all([
    import('@/pages/Dashboard'),
    loadAppNamespaces(getActiveLocale()),
  ]).then(([m]) => ({ default: m.Dashboard })),
);
const Login = lazy(() => import('@/pages/Login').then((m) => ({ default: m.Login })));
const Signup = lazy(() => import('@/pages/Signup').then((m) => ({ default: m.Signup })));
const InstallApprove = lazy(() =>
  import('@/pages/InstallApprove').then((m) => ({ default: m.InstallApprove })),
);
const HeroPoc = lazy(() => import('@/pages/HeroPoc').then((m) => ({ default: m.HeroPoc })));
import { ToastProvider } from '@/components/Toast';
import { AuthProvider, useAuth } from '@/lib/AuthContext';
import { usePreferences, applyBrand } from '@/lib/preferences';
import { api } from '@/lib/api';
import { setSiteMode, useSiteMode } from '@/lib/siteMode';
import type { Theme } from '@/components/ui';

type View = 'landing' | 'dashboard';

// URL do app (dashboard + login + signup). Vazio por padrão: landing e app
// vivem na mesma origem. Só quem separa a landing (domínio raiz) do app
// (subdomínio `app.`) define VITE_APP_URL no build; aí Entrar/Criar conta
// na landing redirecionam pra essa URL.
const APP_URL = (import.meta.env.VITE_APP_URL ?? '').replace(/\/$/, '');

function isAppHost(): boolean {
  if (typeof location === 'undefined') return false;
  return location.hostname.startsWith('app.');
}

function isMarketingHost(): boolean {
  if (typeof location === 'undefined') return false;
  return !isAppHost() && location.hostname !== 'localhost' && !location.hostname.startsWith('127.');
}

function defaultView(): View {
  if (typeof location === 'undefined') return 'landing';
  if (isAppHost()) return 'dashboard';
  // Pathname diferente de "/" = link permanente pra dentro do dashboard
  // (ex.: /servers/42). Faz o link direto funcionar mesmo em hosts que
  // não começam com `app.` (dev local, domínio único, etc.).
  if (location.pathname && location.pathname !== '/') return 'dashboard';
  if (location.hash === '#dashboard') return 'dashboard';
  return 'landing';
}

function Shell() {
  const { prefs, setPref, reset } = usePreferences();
  const { user, loading } = useAuth();
  const { signupEnabled } = useSiteMode();
  const [view, setView] = useState<View>(() => defaultView());

  // SSR: remove o #ssr-hero (hero pré-pintado pelo backend) assim que o React
  // monta — o React já renderizou seu próprio hero no #root com o mesmo texto
  // (mesclado via __LANDING_BOOT__). useLayoutEffect roda antes do paint →
  // swap imperceptível, sem duplicar o hero.
  useLayoutEffect(() => {
    document.getElementById('ssr-hero')?.remove();
  }, []);
  // Modo "criar conta" no auth screen. Toggle local — não persiste em
  // URL pra evitar bookmark de signup que confunde. /signup vira
  // shortcut acessado via link do Login.
  const [authModeRaw, setAuthMode] = useState<'login' | 'signup'>(() =>
    typeof location !== 'undefined' && location.pathname.startsWith('/signup') ? 'signup' : 'login',
  );
  // Cadastro fechado: /signup mostra o login.
  const authMode = signupEnabled ? authModeRaw : 'login';
  // Pós-logout: sempre cair na tela de login (mesmo que o user estava
  // no signup antes). Comparamos com o valor anterior pra disparar só
  // na transição user→null, não em mounts onde user já era null.
  const prevUserRef = useRef(user);
  useEffect(() => {
    if (prevUserRef.current && !user) {
      setAuthMode('login');
      // Limpa /signup da URL pra não reabrir a tela errada num F5.
      if (typeof location !== 'undefined' && location.pathname.startsWith('/signup')) {
        history.replaceState(null, '', '/');
      }
    }
    prevUserRef.current = user;
  }, [user]);

  // Aplica o brand accent (admin → /api/brand) no boot. Atualiza CSS vars
  // de fallback + favicon + theme-color. Endpoint é público, então roda
  // até em landing pré-login. Falha silencioso — fica com o default do
  // index.css (#f97316). Cache 30s via localStorage pra evitar flash de
  // logo trocando na 2ª visita.
  useEffect(() => {
    const cacheKey = 'scenter:brand:v1';
    try {
      const raw = localStorage.getItem(cacheKey);
      if (raw) {
        const c = JSON.parse(raw);
        if (c && typeof c.accent === 'string' && typeof c.at === 'number' && Date.now() - c.at < 24 * 60 * 60_000) {
          applyBrand(c.accent);
        }
      }
    } catch {
      /* ignore */
    }
    void api
      .getBrand()
      .then((b) => {
        applyBrand(b.brandAccent);
        setSiteMode(b);
        try {
          localStorage.setItem(cacheKey, JSON.stringify({ accent: b.brandAccent, at: Date.now() }));
        } catch {
          /* ignore */
        }
      })
      .catch(() => {
        /* sem brand server → fica com o default do CSS */
      });
  }, []);

  // Reage a back/forward do browser — se o usuário sair do dashboard
  // pra "/" (popstate), volta pra landing. Sinaliza tanto via popstate
  // (mudança de path) quanto hashchange (compat legado).
  useEffect(() => {
    const onChange = () => {
      const onApp = isAppHost();
      const onDashboardPath = location.pathname && location.pathname !== '/';
      const hashFlag = location.hash === '#dashboard';
      setView(onApp || onDashboardPath || hashFlag ? 'dashboard' : 'landing');
    };
    window.addEventListener('hashchange', onChange);
    window.addEventListener('popstate', onChange);
    return () => {
      window.removeEventListener('hashchange', onChange);
      window.removeEventListener('popstate', onChange);
    };
  }, []);

  const goDashboard = () => {
    if (APP_URL && isMarketingHost()) {
      location.href = APP_URL;
      return;
    }
    // Empurra um path interno do dashboard pra ativar o histórico.
    if (location.pathname === '/' || !location.pathname) {
      history.pushState(null, '', '/');
    }
    setView('dashboard');
  };
  /**
   * "Criar conta" — sempre leva pro app, no path /signup. Em marketing
   * host com VITE_APP_URL definido faz redirect pleno; senão vai pro view
   * interno + força `authMode=signup`.
   */
  const goSignup = () => {
    if (APP_URL && isMarketingHost()) {
      location.href = `${APP_URL}/signup`;
      return;
    }
    history.pushState(null, '', '/signup');
    setAuthMode('signup');
    setView('dashboard');
  };
  const goLanding = () => {
    // Volta pra raiz e zera o hash legado. Usar pushState pra deixar
    // o browser back button funcionando entre landing e dashboard.
    if (location.pathname !== '/' || location.hash) {
      history.pushState(null, '', '/');
    }
    setView('landing');
  };
  const setTheme = (m: Theme) => setPref('dark', m === 'dark');
  const theme: Theme = prefs.dark ? 'dark' : 'light';

  // Device-code install approval — pública até o ponto de "preciso logar",
  // depois exige auth. Detecta path /install/<CODE> e renderiza UI dedicada.
  // Preserva o code em sessionStorage durante login/signup pra voltar pra
  // cá após autenticar.
  // PoC isolada de variantes de hero — não toca na landing real.
  if (typeof location !== 'undefined' && location.pathname === '/hero-poc') {
    return <HeroPoc />;
  }

  const installMatch =
    typeof location !== 'undefined'
      ? /^\/install\/([A-Z2-9]{4}-[A-Z2-9]{4})$/i.exec(location.pathname)
      : null;
  if (installMatch) {
    const code = installMatch[1]!.toUpperCase();
    // Salva pra Login/Signup poderem voltar pra cá depois do login.
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem('scenter:postauth_redirect', `/install/${code}`);
    }
    if (loading) {
      return (
        <div className="min-h-screen grid place-items-center text-zinc-500 font-mono text-[12px]">
          {i18n.t('common:common.loading_lower')}
        </div>
      );
    }
    if (!user && authMode === 'signup') {
      return <Signup onGoToLogin={() => setAuthMode('login')} onHome={goLanding} theme={theme} setTheme={setTheme} />;
    }
    if (!user && authMode === 'login') {
      // Mostra InstallApprove com prompt de login (cards com botões pra login/signup).
      return (
        <InstallApprove
          code={code}
          onLogin={() => setAuthMode('login')}
          onSignup={signupEnabled ? () => setAuthMode('signup') : undefined}
          onHome={goLanding}
          theme={theme}
          setTheme={setTheme}
        />
      );
    }
    // Logado — renderiza form de aprovação.
    return (
      <InstallApprove
        code={code}
        onLogin={() => undefined}
        onSignup={() => undefined}
        onHome={goLanding}
        theme={theme}
        setTheme={setTheme}
      />
    );
  }

  // Landing is always public — auth only gates the dashboard.
  if (view === 'landing') {
    return (
      <Landing
        theme={theme}
        setTheme={setTheme}
        onEnter={goDashboard}
        onSignup={goSignup}
      />
    );
  }

  // Dashboard view — needs auth.
  if (loading) {
    return (
      <div className="min-h-screen grid place-items-center text-zinc-500 font-mono text-[12px]">
        {i18n.t('common:common.loading_lower')}
      </div>
    );
  }
  if (!user) {
    if (authMode === 'signup') {
      return <Signup onGoToLogin={() => setAuthMode('login')} onHome={goLanding} theme={theme} setTheme={setTheme} />;
    }
    return <Login onGoToSignup={signupEnabled ? () => setAuthMode('signup') : undefined} onHome={goLanding} theme={theme} setTheme={setTheme} />;
  }

  return (
    <Dashboard
      theme={theme}
      setTheme={setTheme}
      onLanding={goLanding}
      prefs={prefs}
      setPref={setPref}
      resetPrefs={reset}
    />
  );
}

/** Fallback enquanto um chunk lazy (Dashboard/Login/etc.) é baixado. */
function ChunkLoading() {
  return (
    <div className="min-h-screen grid place-items-center text-zinc-500 font-mono text-[12px]">
      {i18n.t('common:common.loading_lower')}
    </div>
  );
}

export function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        {/* Boundary única cobre todos os componentes lazy renderizados
            dentro do Shell. Landing é eager, então o marketing host não
            suspende — só o app (dashboard/login) baixa chunk sob demanda. */}
        <Suspense fallback={<ChunkLoading />}>
          <Shell />
        </Suspense>
      </ToastProvider>
    </AuthProvider>
  );
}
