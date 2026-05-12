import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { getStoredToken } from '@/lib/auth';

export interface FontPreset {
  stack: string;
  weight: number;
  tracking: string;
  line: string;
}

export const FONT_PRESETS: Record<string, FontPreset> = {
  'Lilita One': { stack: "'Lilita One', system-ui, sans-serif", weight: 400, tracking: '-0.02em', line: '0.95' },
  Changa: { stack: 'Changa, system-ui, sans-serif', weight: 700, tracking: '-0.025em', line: '0.98' },
  Geist: { stack: 'Geist, system-ui, sans-serif', weight: 600, tracking: '-0.045em', line: '0.92' },
  Anton: { stack: 'Anton, system-ui, sans-serif', weight: 400, tracking: '-0.01em', line: '0.95' },
  'Archivo Black': {
    stack: "'Archivo Black', system-ui, sans-serif",
    weight: 400,
    tracking: '-0.025em',
    line: '0.95',
  },
  'Bricolage Grotesque': {
    stack: "'Bricolage Grotesque', system-ui, sans-serif",
    weight: 700,
    tracking: '-0.035em',
    line: '0.95',
  },
  'Space Grotesk': {
    stack: "'Space Grotesk', system-ui, sans-serif",
    weight: 600,
    tracking: '-0.04em',
    line: '0.95',
  },
  Fraunces: { stack: 'Fraunces, Georgia, serif', weight: 600, tracking: '-0.025em', line: '0.95' },
  'Familjen Grotesk': {
    stack: "'Familjen Grotesk', system-ui, sans-serif",
    weight: 700,
    tracking: '-0.04em',
    line: '0.92',
  },
};

export interface AccentPreset {
  hex: string;
  name: string;
  soft: string;
  hover: string;
}

export const ACCENT_PRESETS: AccentPreset[] = [
  { hex: '#f97316', name: 'Laranja',   soft: 'rgba(249,115,22,.14)', hover: '#fb923c' },
  { hex: '#10b981', name: 'Esmeralda', soft: 'rgba(16,185,129,.14)', hover: '#34d399' },
  { hex: '#06b6d4', name: 'Ciano',     soft: 'rgba(6,182,212,.14)',  hover: '#22d3ee' },
  { hex: '#a3e635', name: 'Lima',      soft: 'rgba(163,230,53,.16)', hover: '#bef264' },
  { hex: '#7c3aed', name: 'Violeta',   soft: 'rgba(124,58,237,.16)', hover: '#a78bfa' },
];

export interface UserPreferences {
  dark: boolean;
  accent: string;
  displayFont: string;
}

const DEFAULTS: UserPreferences = {
  dark: true,
  accent: '#f97316',
  displayFont: 'Lilita One',
};

const STORAGE_KEY = 'scenter:preferences:v1';

function loadFromStorage(): UserPreferences {
  if (typeof localStorage === 'undefined') return DEFAULTS;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<UserPreferences>;
    return {
      dark: typeof parsed.dark === 'boolean' ? parsed.dark : DEFAULTS.dark,
      accent:
        typeof parsed.accent === 'string' && ACCENT_PRESETS.some((a) => a.hex === parsed.accent)
          ? parsed.accent
          : DEFAULTS.accent,
      displayFont:
        typeof parsed.displayFont === 'string' && parsed.displayFont in FONT_PRESETS
          ? parsed.displayFont
          : DEFAULTS.displayFont,
    };
  } catch {
    return DEFAULTS;
  }
}

function saveToStorage(prefs: UserPreferences): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // quota or privacy mode — silent
  }
}

export function applyTheme(dark: boolean): void {
  const html = document.documentElement;
  if (dark) {
    html.classList.add('dark');
    html.classList.remove('light');
    document.body.style.background = '#09090b';
    document.body.style.color = '#e4e4e7';
  } else {
    html.classList.add('light');
    html.classList.remove('dark');
    document.body.style.background = '#fafafa';
    document.body.style.color = '#18181b';
  }
}

export function applyAccent(hex: string): void {
  const p = ACCENT_PRESETS.find((a) => a.hex === hex) ?? ACCENT_PRESETS[0]!;
  const r = document.documentElement.style;
  r.setProperty('--accent', p.hex);
  r.setProperty('--accent-2', p.hover);
  r.setProperty('--accent-soft', p.soft);
}

export function applyDisplayFont(name: string): void {
  const p = FONT_PRESETS[name] ?? FONT_PRESETS['Lilita One']!;
  const r = document.documentElement.style;
  r.setProperty('--display-font', p.stack);
  r.setProperty('--display-weight', String(p.weight));
  r.setProperty('--display-tracking', p.tracking);
  r.setProperty('--display-line', p.line);
}

export interface UsePreferencesResult {
  prefs: UserPreferences;
  setPref: <K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) => void;
  reset: () => void;
}

// Single source of truth for visual prefs.
//
// When the user is logged in, prefs live on the server (`/api/auth/me/preferences`).
// We keep a localStorage mirror for two reasons:
//   1) Apply the saved theme instantly on first paint, before /me resolves
//   2) Anonymous landing visitors still get their preferred theme
//
// Writes hit both: localStorage for instant paint, server for cross-device.
export function usePreferences(): UsePreferencesResult {
  const [prefs, setPrefs] = useState<UserPreferences>(() => loadFromStorage());
  const serverHydrated = useRef(false);

  // Pull server prefs once when an auth token exists. If they don't agree
  // with localStorage, server wins (other devices may have updated it).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!getStoredToken()) return;
    if (serverHydrated.current) return;
    serverHydrated.current = true;
    void api
      .getPreferences()
      .then((server) => {
        setPrefs((prev) => {
          if (
            prev.dark === server.dark &&
            prev.accent === server.accent &&
            prev.displayFont === server.displayFont
          ) {
            return prev;
          }
          saveToStorage(server);
          return server;
        });
      })
      .catch(() => {
        // 401 already handled in api.ts; other errors fall back to local.
      });
  }, []);

  useEffect(() => {
    applyTheme(prefs.dark);
  }, [prefs.dark]);
  useEffect(() => {
    applyAccent(prefs.accent);
  }, [prefs.accent]);
  useEffect(() => {
    applyDisplayFont(prefs.displayFont);
  }, [prefs.displayFont]);

  const setPref = useCallback(
    <K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) => {
      setPrefs((prev) => {
        const next = { ...prev, [key]: value };
        saveToStorage(next);
        // Fire-and-forget: server PATCH is best-effort. If it fails the next
        // page load still has the local copy and re-pulls server on hydrate.
        if (getStoredToken()) {
          void api.updatePreferences({ [key]: value }).catch(() => undefined);
        }
        return next;
      });
    },
    [],
  );

  const reset = useCallback(() => {
    setPrefs(DEFAULTS);
    saveToStorage(DEFAULTS);
    if (getStoredToken()) {
      void api.updatePreferences(DEFAULTS).catch(() => undefined);
    }
  }, []);

  return { prefs, setPref, reset };
}
