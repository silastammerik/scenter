import { useEffect, useState } from 'react';
import { Landing } from '@/pages/Landing';
import { Dashboard } from '@/pages/Dashboard';
import { Login } from '@/pages/Login';
import { AuthProvider, useAuth } from '@/lib/AuthContext';
import { usePreferences } from '@/lib/preferences';
import type { Theme } from '@/components/ui';

type View = 'landing' | 'dashboard';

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
  if (location.hash === '#dashboard') return 'dashboard';
  return 'landing';
}

function Shell() {
  const { prefs, setPref, reset } = usePreferences();
  const { user, loading } = useAuth();
  const [view, setView] = useState<View>(() => defaultView());

  useEffect(() => {
    const onHash = () => setView(location.hash === '#dashboard' ? 'dashboard' : 'landing');
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const target = view === 'dashboard' ? '#dashboard' : '';
    if (location.hash !== target) {
      if (target) location.hash = target;
      else history.replaceState(null, '', location.pathname + location.search);
    }
  }, [view]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setView((v) => (v === 'landing' ? 'dashboard' : 'landing'));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const goDashboard = () => {
    if (APP_URL && isMarketingHost()) {
      location.href = APP_URL;
      return;
    }
    setView('dashboard');
  };
  const goLanding = () => setView('landing');
  const setTheme = (m: Theme) => setPref('dark', m === 'dark');
  const theme: Theme = prefs.dark ? 'dark' : 'light';

  // Landing is always public — auth only gates the dashboard.
  if (view === 'landing') {
    return <Landing theme={theme} setTheme={setTheme} onEnter={goDashboard} />;
  }

  // Dashboard view — needs auth.
  if (loading) {
    return (
      <div className="min-h-screen grid place-items-center text-zinc-500 font-mono text-[12px]">
        carregando…
      </div>
    );
  }
  if (!user) {
    return <Login />;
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

export function App() {
  return (
    <AuthProvider>
      <Shell />
    </AuthProvider>
  );
}
