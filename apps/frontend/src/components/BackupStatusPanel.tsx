/**
 * Painel "Status de backup · últimos 7 dias" da home.
 *
 * Substitui o widget mockado por dados reais do `GET /api/backups/matrix`.
 * Agrega as `cells` da matriz por dia: `ok` vs (`late`+`partial`+`fail`)
 * → vira input do `<BarStack>`. Stats abaixo derivam do mesmo payload
 * (sucesso médio, tamanho total dos últimos backups, última coleta).
 *
 * Wrap externo (Home) já cuida do FeatureGate de `backups.read` — esse
 * componente assume que o caller permite renderizar (no Free a Home
 * pula o card inteiro).
 */

import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { fmtNumber } from '@/lib/intl';
import type { BackupMatrixResponse, BackupTimelinePoint } from '@repo/types';
import { api } from '@/lib/api';
import { BarStack, Card } from '@/components/ui';

export function BackupStatusPanel() {
  const { t } = useTranslation('backups');
  const weekdays = t('panel.weekdays', { returnObjects: true }) as string[];
  const [matrix, setMatrix] = useState<BackupMatrixResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    api
      .getBackupMatrix(7)
      .then((m) => {
        if (!cancelled) setMatrix(m);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const { timeline, stats } = useMemo(() => {
    if (!matrix) return { timeline: [] as BackupTimelinePoint[], stats: null };
    const timeline: BackupTimelinePoint[] = matrix.days.map((iso, i) => {
      let ok = 0;
      let fail = 0;
      for (const row of matrix.rows) {
        const cell = row.cells[i];
        if (cell == null) continue;
        if (cell === 'ok') ok++;
        else fail++; // late, partial, fail → "não-ok"
      }
      return { label: formatWeekday(iso, weekdays), ok, fail };
    });

    let totalOk = 0;
    let totalCells = 0;
    let totalBytes = 0;
    let lastRun: Date | null = null;
    for (const row of matrix.rows) {
      for (const c of row.cells) {
        if (c == null) continue;
        totalCells++;
        if (c === 'ok') totalOk++;
      }
      if (row.lastSizeBytes != null) totalBytes += row.lastSizeBytes;
      if (row.lastRunDate) {
        const d = new Date(row.lastRunDate);
        if (!lastRun || d > lastRun) lastRun = d;
      }
    }
    const successPct = totalCells > 0 ? (totalOk / totalCells) * 100 : null;
    return {
      timeline,
      stats: {
        successPct,
        totalBytes,
        lastRun,
        serversCovered: matrix.rows.length,
      },
    };
  }, [matrix, weekdays]);

  // Sem dados — esconde o card (em vez de renderizar shell vazia que
  // engana visualmente). Caller decide se mostra mensagem alternativa.
  const hasAnyData = matrix && matrix.rows.length > 0 && (stats?.successPct != null);

  if (loading) {
    return (
      <Card className="p-4">
        <h2 className="text-[14px] font-medium mb-3">{t('panel.title')}</h2>
        <div className="h-[120px] grid place-items-center text-zinc-500 font-mono text-[11px]">
          {t('panel.loading')}
        </div>
      </Card>
    );
  }

  if (error) {
    return (
      <Card className="p-4">
        <h2 className="text-[14px] font-medium mb-3">{t('panel.title')}</h2>
        <div className="text-[12px] text-rose-300 font-mono">{error}</div>
      </Card>
    );
  }

  if (!hasAnyData) {
    return (
      <Card className="p-4">
        <h2 className="text-[14px] font-medium mb-3">{t('panel.title')}</h2>
        <div className="text-[12.5px] text-zinc-500 leading-relaxed">{t('panel.empty')}</div>
      </Card>
    );
  }

  return (
    <Card className="p-4">
      <div className="flex items-baseline justify-between mb-3">
        <h2 className="text-[14px] font-medium">{t('panel.title')}</h2>
        <div className="flex items-center gap-3 text-[11px] font-mono text-zinc-500">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-sm bg-emerald-500" />
            {t('panel.legend_success')}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-sm bg-rose-500" />
            {t('panel.legend_fail')}
          </span>
        </div>
      </div>
      <BarStack data={timeline} w={760} h={120} />
      <div className="mt-3 grid grid-cols-3 gap-4 text-[12px] pt-3 border-t hairline">
        <div>
          <div className="text-zinc-500 text-[11px] uppercase tracking-wider">{t('panel.stat_success_avg')}</div>
          <div className="text-zinc-100 mt-0.5 font-mono">
            {stats?.successPct != null
              ? `${fmtDecimal1(stats.successPct)}%`
              : '—'}
          </div>
        </div>
        <div>
          <div className="text-zinc-500 text-[11px] uppercase tracking-wider">{t('panel.stat_total_size')}</div>
          <div className="text-zinc-100 mt-0.5 font-mono">
            {stats && stats.totalBytes > 0 ? formatBytes(stats.totalBytes) : '—'}
          </div>
        </div>
        <div>
          <div className="text-zinc-500 text-[11px] uppercase tracking-wider">{t('panel.stat_last_run')}</div>
          <div className="text-zinc-100 mt-0.5 font-mono">
            {stats?.lastRun ? formatRelative(stats.lastRun, t) : '—'}
          </div>
        </div>
      </div>
    </Card>
  );
}

function formatWeekday(iso: string, weekdays: string[]): string {
  // `YYYY-MM-DD` em UTC → mapeia pro dia da semana via array localizado.
  // Usar UTC pra bater com o índice dos cells (que vem em UTC do backend).
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y!, m! - 1, d!));
  return weekdays[date.getUTCDay()] ?? iso;
}

/** 1 casa decimal no separador do idioma ativo (pt-BR: `98,5`). */
function fmtDecimal1(n: number): string {
  return fmtNumber(n, { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false });
}

function formatBytes(bytes: number): string {
  const gb = bytes / (1024 ** 3);
  if (gb >= 1) return `${fmtDecimal1(gb)} GB`;
  const mb = bytes / (1024 ** 2);
  return `${fmtDecimal1(mb)} MB`;
}

function formatRelative(d: Date, t: (key: string, params?: Record<string, unknown>) => string): string {
  const diff = Date.now() - d.getTime();
  const h = Math.floor(diff / (60 * 60_000));
  if (h < 1) {
    const m = Math.max(1, Math.floor(diff / 60_000));
    return t('panel.rel_min', { n: m });
  }
  if (h < 48) return t('panel.rel_hour', { n: h });
  const days = Math.floor(h / 24);
  return t('panel.rel_day', { n: days });
}
