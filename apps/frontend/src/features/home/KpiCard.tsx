/**
 * Card de KPI da home — label uppercase + valor grande + sub-label.
 *
 * Modo "alerta" via `tone`: quando o KPI representa risco real
 * (ex.: CVEs pendentes), aplicamos borda/fundo/cor coordenados pra
 * o card destacar visualmente em vez de ficar uniforme com os
 * KPIs neutros (total/saudáveis). `'kev'` ainda adiciona pulse —
 * KEV é vulnerabilidade já sendo explorada e merece o nível máximo
 * de chamado de atenção.
 *
 * Sparkline opcional: só renderiza quando `line` está presente E é
 * de dado REAL (não mais ondinhas decorativas).
 */

import React from 'react';
import { Card, Sparkline } from '@/components/ui';

export type KpiTone = 'neutral' | 'warn' | 'crit' | 'kev';

const TONE_STYLES: Record<KpiTone, {
  card: string;
  value: string;
  pulseDot?: boolean;
}> = {
  neutral: {
    card: '',
    value: 'text-zinc-100',
  },
  warn: {
    // âmbar — high/medium em aberto, situação séria mas não emergência
    card: 'border-amber-500/40 bg-amber-500/[.04]',
    value: 'text-amber-200',
  },
  crit: {
    // rose — critical em aberto, precisa de atenção rápida
    card: 'border-rose-500/50 bg-rose-500/[.05]',
    value: 'text-rose-200',
  },
  kev: {
    // rose intenso + pulse — KEV (CISA Known Exploited Vulnerabilities):
    // alguém ATUALMENTE explora essa CVE in-the-wild.
    card: 'border-rose-500/70 bg-rose-500/[.08] ring-1 ring-rose-500/30',
    value: 'text-rose-100',
    pulseDot: true,
  },
};

export function KpiCard({
  label,
  value,
  sub,
  line,
  lineColor = 'var(--accent)',
  trend,
  tone = 'neutral',
  onClick,
}: {
  label: string;
  value: string;
  sub: string;
  /** Série histórica REAL (não decorativa). Quando ausente, o card fica
   *  só com valor + sub-label — sem sparkline mockado. */
  line?: number[];
  lineColor?: string;
  trend?: string;
  /** Tom semântico: chama atenção quando o KPI representa risco. */
  tone?: KpiTone;
  /** Quando fornecido, o card vira clicável (cursor + hover + role=button). */
  onClick?: () => void;
}) {
  const hasLine = Array.isArray(line) && line.length >= 2;
  const styles = TONE_STYLES[tone];
  const interactive = typeof onClick === 'function';
  return (
    <Card
      className={`p-4 ${styles.card} ${interactive ? 'cursor-pointer hover:bg-white/[.02] transition-colors' : ''}`}
      role={interactive ? 'button' : undefined}
      tabIndex={interactive ? 0 : undefined}
      onClick={interactive ? onClick : undefined}
      onKeyDown={
        interactive
          ? (e: React.KeyboardEvent) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
    >
      <div className="flex items-center justify-between mb-1">
        <span className="text-[11px] uppercase tracking-wider text-zinc-500 inline-flex items-center gap-1.5">
          {styles.pulseDot && (
            <span className="relative inline-flex w-1.5 h-1.5">
              <span className="absolute inset-0 rounded-full bg-rose-400" />
              <span className="absolute -inset-1 rounded-full bg-rose-400/40 animate-ping" />
            </span>
          )}
          {label}
        </span>
        {trend && <span className="text-[11px] font-mono text-zinc-500">{trend}</span>}
      </div>
      <div className="flex items-end justify-between gap-3">
        <div>
          <div className={`text-[28px] leading-none font-semibold tabnum ${styles.value}`}>{value}</div>
          <div className="mt-1 text-[12px] text-zinc-500">{sub}</div>
        </div>
        {hasLine && (
          <div className="w-[120px]" style={{ color: lineColor }}>
            <Sparkline data={line!} w={120} h={36} stroke="currentColor" area />
          </div>
        )}
      </div>
    </Card>
  );
}
