import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { I } from '@/components/icons';
import type { MockActivityTone, BackupTimelinePoint, ServerStatus } from '@repo/types';

// ── Hex mark logo ──────────────────────────────────────────────────
export function HexMark({ size = 28, animated = true }: { size?: number; animated?: boolean }) {
  return (
    <span className="relative inline-block align-middle" style={{ width: size, height: size }}>
      <svg viewBox="0 0 32 32" width={size} height={size} className={animated ? 'hex-rot' : ''}>
        <defs>
          <linearGradient id="hexGrad" x1="0" x2="1" y1="0" y2="1">
            <stop offset="0" stopColor="var(--accent)" />
            <stop offset="1" stopColor="var(--accent-2)" />
          </linearGradient>
        </defs>
        <polygon points="16,2 28,9 28,23 16,30 4,23 4,9" fill="none" stroke="url(#hexGrad)" strokeWidth="1.5" />
        <polygon
          points="16,7 24,11.5 24,20.5 16,25 8,20.5 8,11.5"
          fill="none"
          stroke="url(#hexGrad)"
          strokeWidth="1"
          opacity=".55"
        />
        <circle cx="16" cy="16" r="2.2" fill="url(#hexGrad)" />
      </svg>
    </span>
  );
}

export function Wordmark({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  const text = size === 'lg' ? 'text-3xl' : size === 'sm' ? 'text-sm' : 'text-[15px]';
  const px = size === 'lg' ? 44 : size === 'sm' ? 18 : 22;
  return (
    <span className="inline-flex items-center gap-2">
      <HexMark size={px} />
      <span className={`font-semibold tracking-tight ${text}`}>
        <span style={{ color: 'var(--accent)' }}>s</span>Center
      </span>
    </span>
  );
}

// ── Status dot with pulse ──────────────────────────────────────────
/** Inclui também 'na' pra atividades sem severidade definida. */
type StatusDotKind = ServerStatus | MockActivityTone | 'na';

const STATUS_COLORS: Record<StatusDotKind, string> = {
  ok: '#10b981',
  warn: '#f59e0b',
  crit: '#f43f5e',
  info: '#06b6d4',
  idle: '#71717a',
  na: '#52525b',
};

export function StatusDot({
  kind = 'ok',
  pulse = true,
  size = 8,
}: {
  kind?: StatusDotKind;
  pulse?: boolean;
  size?: number;
}) {
  return (
    <span
      className={`inline-block rounded-full ${pulse && kind !== 'info' && kind !== 'idle' ? `pulse-${kind}` : ''}`}
      style={{ width: size, height: size, background: STATUS_COLORS[kind] ?? STATUS_COLORS.idle }}
    />
  );
}

// ── Sparkline ──────────────────────────────────────────────────────
export function Sparkline({
  data,
  w = 120,
  h = 28,
  stroke = 'currentColor',
  area = false,
  opacity = 0.9,
  fluid = false,
}: {
  data: number[];
  w?: number;
  h?: number;
  stroke?: string;
  area?: boolean;
  opacity?: number;
  /**
   * Quando true, o SVG preenche a largura do container (width="100%") em vez
   * de travar em `w` pixels. `w`/`h` continuam definindo o sistema de
   * coordenadas via viewBox. Usado no mock da landing pra não estourar o
   * card no mobile. Default false: callers existentes seguem com largura fixa.
   */
  fluid?: boolean;
}) {
  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = Math.max(1, max - min);
  const step = w / (data.length - 1);
  const points = data.map(
    (v, i) => `${(i * step).toFixed(2)},${(h - ((v - min) / range) * (h - 2) - 1).toFixed(2)}`,
  );
  const path = `M${points.join(' L')}`;
  const areaPath = area ? `${path} L${w},${h} L0,${h} Z` : null;
  const id = useMemo(() => `spk${Math.random().toString(36).slice(2, 8)}`, []);
  return (
    <svg
      width={fluid ? '100%' : w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio={fluid ? 'none' : undefined}
      className="block"
    >
      {area && areaPath && (
        <>
          <defs>
            <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor={stroke} stopOpacity=".25" />
              <stop offset="1" stopColor={stroke} stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={areaPath} fill={`url(#${id})`} />
        </>
      )}
      <path
        d={path}
        fill="none"
        stroke={stroke}
        strokeWidth="1.4"
        strokeLinejoin="round"
        strokeLinecap="round"
        opacity={opacity}
      />
    </svg>
  );
}

// ── Mini bar gauge (for CPU/RAM/disk) ──────────────────────────────
type GaugeTone = 'ok' | 'warn' | 'crit';

export function Gauge({
  label,
  value,
  suffix = '%',
  tone,
}: {
  label: string;
  value: number;
  suffix?: string;
  tone?: GaugeTone;
}) {
  const t: GaugeTone = tone ?? (value > 85 ? 'crit' : value > 70 ? 'warn' : 'ok');
  const colorMap: Record<GaugeTone, string> = { ok: 'var(--ok)', warn: 'var(--warn)', crit: 'var(--crit)' };
  return (
    <div>
      <div className="flex justify-between items-baseline">
        <span className="text-[11px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400">{label}</span>
        <span className="font-mono text-[12px] tabnum">
          {value}
          {suffix}
        </span>
      </div>
      <div className="mt-1 h-1.5 rounded-full bg-zinc-200/60 dark:bg-white/[.04] overflow-hidden">
        <div
          className="h-full rounded-full"
          style={{ width: `${Math.min(100, value)}%`, background: colorMap[t] }}
        />
      </div>
    </div>
  );
}

// ── Badge ──────────────────────────────────────────────────────────
type BadgeTone = 'neutral' | 'ok' | 'warn' | 'crit' | 'accent' | 'panel';

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: 'bg-zinc-100 text-zinc-700 dark:bg-white/[.05] dark:text-zinc-300',
  ok: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  warn: 'bg-amber-500/10 text-amber-600 dark:text-amber-300',
  crit: 'bg-rose-500/10 text-rose-600 dark:text-rose-300',
  accent: 'text-[color:var(--accent)]',
  panel: 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800/70 dark:text-zinc-200',
};

export function Badge({
  children,
  tone = 'neutral',
  mono = false,
  title,
}: {
  children: ReactNode;
  tone?: BadgeTone;
  mono?: boolean;
  title?: string;
}) {
  const accentStyle: CSSProperties = tone === 'accent' ? { background: 'var(--accent-soft)' } : {};
  return (
    <span
      style={accentStyle}
      title={title}
      className={`inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded-md text-[11px] ${mono ? 'font-mono' : ''} ${BADGE_TONES[tone]}`}
    >
      {children}
    </span>
  );
}

// ── Generic surface card ───────────────────────────────────────────
export function Card({
  className = '',
  children,
  ...rest
}: React.HTMLAttributes<HTMLDivElement> & { children: ReactNode }) {
  return (
    <div {...rest} className={`rounded-lg border hairline surface-1 ${className}`}>
      {children}
    </div>
  );
}

// ── Mini bar chart for backup timeline ─────────────────────────────
export function BarStack({ data, w = 360, h = 90 }: { data: BackupTimelinePoint[]; w?: number; h?: number }) {
  const max = Math.max(...data.map((d) => d.ok + d.fail));
  const bw = w / data.length;
  const pad = 8;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width="100%" height={h} className="block">
      {data.map((d, i) => {
        const total = d.ok + d.fail;
        const totalH = (total / max) * (h - 22);
        const failH = (d.fail / max) * (h - 22);
        const okH = totalH - failH;
        const x = i * bw + pad;
        const bWidth = bw - pad * 2;
        return (
          <g key={d.label}>
            <rect x={x} y={h - 16 - okH} width={bWidth} height={okH} rx="2" fill="var(--ok)" opacity=".85" />
            {failH > 0 && (
              <rect
                x={x}
                y={h - 16 - okH - failH}
                width={bWidth}
                height={failH}
                rx="2"
                fill="var(--crit)"
                opacity=".9"
              />
            )}
            <text
              x={x + bWidth / 2}
              y={h - 4}
              textAnchor="middle"
              className="fill-zinc-500 text-[10px]"
              style={{ fontFamily: 'Geist Mono, monospace' }}
            >
              {d.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

// ── KBD chip ───────────────────────────────────────────────────────
export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="px-1.5 py-0.5 rounded border hairline bg-white/[.03] dark:bg-white/[.04] text-[10.5px] font-mono text-zinc-600 dark:text-zinc-300">
      {children}
    </kbd>
  );
}

// ── Tabs ──────────────────────────────────────────────────────────
export interface TabSpec {
  id: string;
  /** Aceita ReactNode pra permitir ícones/logos (ex.: aba cPanel/Plesk). */
  label: React.ReactNode;
  count?: number;
}

export function Tabs({
  tabs,
  value,
  onChange,
}: {
  tabs: TabSpec[];
  value: string;
  onChange: (id: string) => void;
}) {
  // Mobile/desktop: a row de abas pode exceder a largura — `overflow-x-auto`
  // + `whitespace-nowrap` permite scroll horizontal interno sem quebrar pra
  // duas linhas. `no-scrollbar` esconde a barrinha (rola via trackpad/shift-
  // wheel) — evita o scrollbar de 10px poluindo o header em telas estreitas.
  return (
    <div className="flex items-center gap-1 border-b hairline overflow-x-auto no-scrollbar">
      {tabs.map((t) => {
        const active = t.id === value;
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => onChange(t.id)}
            className={`shrink-0 px-3 py-2 text-[13px] -mb-px border-b transition-colors whitespace-nowrap ${
              active
                ? 'text-[color:var(--accent)] border-[color:var(--accent)]'
                : 'text-zinc-500 dark:text-zinc-400 border-transparent hover:text-zinc-800 dark:hover:text-zinc-200'
            }`}
          >
            {t.label}
            {t.count != null && <span className="ml-1.5 text-[10px] font-mono text-zinc-400">{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

// ── Button ─────────────────────────────────────────────────────────
type BtnVariant = 'primary' | 'outline' | 'ghost' | 'soft' | 'danger';
type BtnSize = 'sm' | 'md' | 'lg';

const BTN_SIZES: Record<BtnSize, string> = {
  sm: 'h-7 text-[12px] px-2.5',
  md: 'h-8 text-[13px] px-3',
  lg: 'h-10 text-[14px] px-4',
};

const BTN_VARIANTS: Record<BtnVariant, string> = {
  primary: 'text-zinc-950 font-medium border border-transparent shadow-sm',
  outline: 'border hairline bg-white/[.02] hover:bg-white/[.05] dark:hover:bg-white/[.05]',
  ghost: 'hover:bg-black/[.04] dark:hover:bg-white/[.06]',
  soft: 'border hairline bg-zinc-50 dark:bg-white/[.03] hover:bg-zinc-100 dark:hover:bg-white/[.06]',
  danger: 'border border-rose-500/30 text-rose-500 hover:bg-rose-500/10',
};

export function Btn({
  variant = 'ghost',
  size = 'md',
  className = '',
  children,
  style,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: BtnVariant;
  size?: BtnSize;
}) {
  const baseStyle: CSSProperties = variant === 'primary' ? { background: 'var(--accent)' } : {};
  return (
    <button
      type="button"
      {...rest}
      style={{ ...baseStyle, ...(style ?? {}) }}
      className={`ring-accent rounded-md inline-flex items-center justify-center gap-1.5 transition-colors ${BTN_SIZES[size]} ${BTN_VARIANTS[variant]} ${className}`}
    >
      {children}
    </button>
  );
}

// ── Toggle / theme switch ──────────────────────────────────────────
export type Theme = 'dark' | 'light';

export function ThemeToggle({ theme, setTheme }: { theme: Theme; setTheme: (t: Theme) => void }) {
  const { t } = useTranslation('common');
  return (
    <button
      type="button"
      onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
      className="ring-accent h-8 w-8 grid place-items-center rounded-md border hairline hover:bg-white/[.04] text-zinc-500 dark:text-zinc-300"
      aria-label={t('theme.toggle')}
    >
      {theme === 'dark' ? <I.Sun size={14} /> : <I.Moon size={14} />}
    </button>
  );
}

// ── Live ticker hook (keeps numbers gently moving) ─────────────────
export function useTicker<T>(initial: T, fn: (prev: T) => T, ms = 2400): T {
  const [v, setV] = useState<T>(initial);
  useEffect(() => {
    const id = setInterval(() => setV((prev) => fn(prev)), ms);
    return () => clearInterval(id);
  }, [ms, fn]);
  return v;
}

// ── Drop-shadow line chart for hero ────────────────────────────────
export function MiniArea({
  data,
  w,
  h,
  stroke = 'var(--accent)',
  fillId = 'hero-area',
}: {
  data: number[];
  w: number;
  h: number;
  stroke?: string;
  fillId?: string;
}) {
  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = Math.max(1, max - min);
  const step = w / (data.length - 1);
  const pts = data.map((v, i) => [i * step, h - ((v - min) / range) * (h - 8) - 4] as const);
  const d = `M${pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' L')}`;
  const area = `${d} L${w},${h} L0,${h} Z`;
  return (
    <svg width="100%" height={h} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="block">
      <defs>
        <linearGradient id={fillId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={stroke} stopOpacity=".35" />
          <stop offset="1" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${fillId})`} />
      <path d={d} fill="none" stroke={stroke} strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}
