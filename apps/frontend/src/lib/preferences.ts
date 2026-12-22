import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import i18n from '@/i18n';
import {
  applyHreflangTags,
  applyHtmlLang,
  buildLocalePath,
  isLocale,
  localeFromPath,
  persistLocale,
  type Locale,
} from '@/lib/locale';
import { setActiveLocale } from '@/lib/router';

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
  { hex: '#f97316', get name() { return i18n.t('common:accent.orange'); },   soft: 'rgba(249,115,22,.14)', hover: '#fb923c' },
  { hex: '#10b981', get name() { return i18n.t('common:accent.emerald'); }, soft: 'rgba(16,185,129,.14)', hover: '#34d399' },
  { hex: '#06b6d4', get name() { return i18n.t('common:accent.cyan'); },     soft: 'rgba(6,182,212,.14)',  hover: '#22d3ee' },
  { hex: '#a3e635', get name() { return i18n.t('common:accent.lime'); },      soft: 'rgba(163,230,53,.16)', hover: '#bef264' },
  { hex: '#7c3aed', get name() { return i18n.t('common:accent.violet'); },   soft: 'rgba(124,58,237,.16)', hover: '#a78bfa' },
];

export type VulnSeverity = 'critical' | 'high' | 'medium' | 'low';

export interface UserPreferences {
  dark: boolean;
  accent: string;
  displayFont: string;
  /** Override do feed "Atividade recente" (clampado pelo admin no backend). */
  activityViewMaxCount?: number;
  activityViewMaxDays?: number;
  /** Severidades de vuln. nas quais o usuário quer ser notificado por email. */
  vulnNotifySeverities?: VulnSeverity[];
  /** Idioma (código de uma pasta em `src/locales/`). Sincronizado com
   * i18next.language. Ver `src/lib/locale.ts`. */
  locale?: string;
  /** Auto-logout por inatividade (min). undefined = default do sistema (30).
   *  Range 5–480. Teto duro continua sendo o refresh token (7 dias). */
  sessionIdleTimeoutMin?: number;
  /** Última versão de Novidades vista (badge de "novidade não vista"). */
  changelogLastSeenVersion?: string;
  /** Timestamp ISO da activity mais recente já vista no sininho. Persistido
   *  server-side (cross-device), sem mirror em localStorage. */
  notificationsLastSeenAt?: string;
  /** Habilita notifications nativas do browser. Requer permission='granted'. */
  notificationsBrowserEnabled?: boolean;
  /** ISO do último digest disparado. Rate-limit 1×/dia. */
  notificationsLastDigestAt?: string;
}

const DEFAULTS: UserPreferences = {
  dark: true,
  accent: '#f97316',
  displayFont: 'Lilita One',
  vulnNotifySeverities: ['critical'],
};

const ALL_SEVERITIES: VulnSeverity[] = ['critical', 'high', 'medium', 'low'];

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
      vulnNotifySeverities: Array.isArray(parsed.vulnNotifySeverities)
        ? (parsed.vulnNotifySeverities.filter((s) => ALL_SEVERITIES.includes(s as VulnSeverity)) as VulnSeverity[])
        : DEFAULTS.vulnNotifySeverities,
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

/**
 * Aplica o brand accent (admin → `/api/brand`) no favicon + theme-color
 * + CSS vars de fallback. Separado do `applyAccent` porque o favicon
 * representa **a marca** (escolhida pelo dono do sCenter), não a
 * preferência pessoal do usuário logado.
 *
 * Chamado:
 *   - 1x no boot (App.tsx) — antes do user prefs hydratar
 *   - Quando admin salva em /admin/brand
 *
 * Estratégia favicon: data URI inline em vez do /favicon.svg estático.
 * Motivo: o SVG em /public não acessa CSS vars da página E é cacheado
 * agressivamente pelo browser; data URI bypassa o cache e injeta as
 * cores literais escolhidas no admin.
 */
export function applyBrand(brandAccent: string): void {
  // Brand wins os CSS vars enquanto o user não tiver override pessoal.
  // O useEffect do usePreferences vai reaplicar o accent do user depois
  // se houver — comportamento intencional (UI pode ser personalizada,
  // favicon/marca não).
  const preset = ACCENT_PRESETS.find((a) => a.hex === brandAccent);
  const accent = brandAccent;
  const accent2 = preset?.hover ?? lighten(brandAccent, 0.12);
  const soft = preset?.soft ?? rgbaSoft(brandAccent, 0.14);

  const r = document.documentElement.style;
  r.setProperty('--accent', accent);
  r.setProperty('--accent-2', accent2);
  r.setProperty('--accent-soft', soft);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
<defs><linearGradient id="g" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="${accent}"/><stop offset="1" stop-color="${accent2}"/></linearGradient></defs>
<polygon points="16,2 28,9 28,23 16,30 4,23 4,9" fill="none" stroke="url(#g)" stroke-width="1.5"/>
<polygon points="16,7 24,11.5 24,20.5 16,25 8,20.5 8,11.5" fill="none" stroke="url(#g)" stroke-width="1" opacity=".55"/>
<circle cx="16" cy="16" r="2.2" fill="url(#g)"/>
</svg>`;
  const href = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;

  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    link.type = 'image/svg+xml';
    document.head.appendChild(link);
  }
  link.href = href;

  let mask = document.querySelector<HTMLLinkElement>('link[rel="mask-icon"]');
  if (!mask) {
    mask = document.createElement('link');
    mask.rel = 'mask-icon';
    document.head.appendChild(mask);
  }
  mask.href = href;
  mask.setAttribute('color', accent);

  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.content = accent;
}

/** Clareia um hex `#RRGGBB` em ~`amount` (0..1). Heurística simples
 *  baseada em interpolar cada canal em direção a 255. Suficiente pra
 *  derivar `accent-2` quando o brand accent não é um preset. */
function lighten(hex: string, amount: number): string {
  const m = hex.match(/^#([0-9a-f]{6})$/i);
  if (!m || !m[1]) return hex;
  const c = m[1];
  const r = parseInt(c.slice(0, 2), 16);
  const g = parseInt(c.slice(2, 4), 16);
  const b = parseInt(c.slice(4, 6), 16);
  const mix = (n: number) => Math.min(255, Math.round(n + (255 - n) * amount));
  const hh = (n: number) => mix(n).toString(16).padStart(2, '0');
  return `#${hh(r)}${hh(g)}${hh(b)}`;
}

function rgbaSoft(hex: string, alpha: number): string {
  const m = hex.match(/^#([0-9a-f]{6})$/i);
  if (!m || !m[1]) return `rgba(249,115,22,${alpha})`;
  const c = m[1];
  return `rgba(${parseInt(c.slice(0, 2), 16)},${parseInt(c.slice(2, 4), 16)},${parseInt(c.slice(4, 6), 16)},${alpha})`;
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
  const { user } = useAuth();

  // Pull server prefs UMA VEZ por sessão, SÓ quando o user está autenticado
  // de fato (AuthContext.user existe).
  //
  // Histórico: antes da Fase B (cookie HttpOnly) checávamos getStoredToken()
  // — quebrou quando token virou cookie. Tentar bater no servidor sempre
  // funcionava pra sync de logado, mas em visitante anônimo gerava 401 sem
  // problema. PORÉM: se o servidor tem prefs antigas com `dark: false`
  // (default antigo de quando criamos o user), elas sobrescreviam o local
  // dark do user — Login aparecia light mesmo o user estando em dark no
  // Dashboard. Solução: só sincroniza quando user está logado de verdade.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!user) return;
    if (serverHydrated.current) return;
    serverHydrated.current = true;
    void api
      .getPreferences()
      .then((server) => {
        setPrefs((prev) => {
          const sameSeverities =
            JSON.stringify(prev.vulnNotifySeverities ?? []) ===
            JSON.stringify(server.vulnNotifySeverities ?? []);
          if (
            prev.dark === server.dark &&
            prev.accent === server.accent &&
            prev.displayFont === server.displayFont &&
            prev.locale === server.locale &&
            prev.sessionIdleTimeoutMin === server.sessionIdleTimeoutMin &&
            prev.changelogLastSeenVersion === server.changelogLastSeenVersion &&
            sameSeverities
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
  }, [user]);

  useEffect(() => {
    applyTheme(prefs.dark);
  }, [prefs.dark]);
  useEffect(() => {
    applyAccent(prefs.accent);
  }, [prefs.accent]);
  // Sync locale do server (cross-device) → i18next + URL prefix. Roda
  // depois do hydrate via /me/preferences. Se o usuário trocou idioma em
  // outro device, este sync atualiza a sessão atual.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!prefs.locale) return;
    // Idioma salvo que este build não tem (ex: removido): ignora.
    if (!isLocale(prefs.locale)) return;
    const next: Locale = prefs.locale;
    if (i18n.language === next) return;
    void i18n.changeLanguage(next);
    persistLocale(next);
    setActiveLocale(next);
    applyHtmlLang(next);
    const { rest } = localeFromPath(location.pathname);
    const newPath = buildLocalePath(next, rest);
    if (location.pathname !== newPath) {
      history.replaceState(null, '', newPath);
    }
    applyHreflangTags(next, rest);
  }, [prefs.locale]);
  useEffect(() => {
    applyDisplayFont(prefs.displayFont);
  }, [prefs.displayFont]);

  const setPref = useCallback(
    <K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) => {
      setPrefs((prev) => {
        const next = { ...prev, [key]: value };
        saveToStorage(next);
        // Fire-and-forget: server PATCH is best-effort. Visitante anônimo
        // ganha 401 silencioso (api.ts trata onUnauthorized). Usuário logado
        // (Bearer OU cookie HttpOnly) sincroniza cross-device.
        void api.updatePreferences({ [key]: value }).catch(() => undefined);
        return next;
      });
    },
    [],
  );

  const reset = useCallback(() => {
    setPrefs(DEFAULTS);
    saveToStorage(DEFAULTS);
    // Mesmo trato do setPref — 401 silencioso pra visitante anônimo.
    void api.updatePreferences(DEFAULTS).catch(() => undefined);
  }, []);

  return { prefs, setPref, reset };
}
