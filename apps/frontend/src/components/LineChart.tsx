import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { fmtTime } from '@/lib/intl';
import type { HistoryPoint } from '@repo/types';

interface LineChartProps {
  points: HistoryPoint[];
  /**
   * Largura do COORDINATE SPACE do viewBox — não é a largura visual final.
   * O SVG estica horizontalmente pra preencher o container (via
   * `preserveAspectRatio="none"` + `width="100%"`). Mudar esse número só
   * muda a "resolução" interna (impacta arredondamento dos pontos), não
   * o tamanho na tela.
   */
  width?: number;
  height?: number;
  /** Override y-axis range. Null entries mean "use data extents". */
  yMin?: number | null;
  yMax?: number | null;
  /** Color for the line + area. CSS color or var(). */
  color?: string;
  /** Formatter for the value shown in the hover tooltip. */
  formatValue?: (v: number) => string;
  /** Label suffix appended to values (e.g. "%", "ms"). */
  unit?: string;
}

/**
 * Lightweight time-series line chart. No external libs — SVG path + interactive
 * crosshair. Designed for small dashboard cards (200-400px wide).
 *
 * Renders an area gradient below the line so even sparse data reads as a
 * "trend over time" rather than dots. Null buckets (no data) cause line
 * segments to break, avoiding misleading interpolation across gaps.
 */
export function LineChart({
  points,
  width = 320,
  height = 100,
  yMin,
  yMax,
  color = 'var(--accent)',
  formatValue,
  unit = '',
}: LineChartProps) {
  const PAD = { top: 8, right: 4, bottom: 14, left: 4 };
  const innerW = width - PAD.left - PAD.right;
  const innerH = height - PAD.top - PAD.bottom;

  // Pre-compute everything that depends only on the data.
  const { segments, dataMin, dataMax, allXY } = useMemo(() => {
    if (points.length === 0) {
      return { segments: [] as string[], dataMin: 0, dataMax: 1, allXY: [] as Array<{ x: number; y: number; p: HistoryPoint }> };
    }
    const vals = points.map((p) => p.v).filter((v): v is number => v != null);
    const dMin = vals.length > 0 ? Math.min(...vals) : 0;
    const dMax = vals.length > 0 ? Math.max(...vals) : 1;

    const yLo = yMin ?? Math.min(dMin, 0);
    const yHi = yMax ?? Math.max(dMax, dMin + 1);
    const range = Math.max(1e-6, yHi - yLo);

    const step = points.length > 1 ? innerW / (points.length - 1) : 0;
    const xy: Array<{ x: number; y: number; p: HistoryPoint }> = points.map((p, i) => ({
      x: PAD.left + i * step,
      y:
        p.v == null
          ? Number.NaN
          : PAD.top + (innerH - ((p.v - yLo) / range) * innerH),
      p,
    }));

    // Break line into segments at null gaps so we don't interpolate across them.
    const segs: string[] = [];
    let cur = '';
    for (const pt of xy) {
      if (Number.isNaN(pt.y)) {
        if (cur) {
          segs.push(cur);
          cur = '';
        }
      } else if (cur === '') {
        cur = `M${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
      } else {
        cur += ` L${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
      }
    }
    if (cur) segs.push(cur);
    return { segments: segs, dataMin: dMin, dataMax: dMax, allXY: xy };
  }, [points, innerW, innerH, PAD.left, PAD.top, yMin, yMax]);

  // Area path: cada segmento contínuo (≥ 2 pontos) ganha seu próprio
  // polígono fechado pra preenchimento com gradiente. Segmentos de UM
  // PONTO SÓ ("M x,y" sem nenhum L) entram como `<circle>` no render do
  // SVG e DEVEM ser ignorados aqui — `split(' L').pop()` num segmento
  // sem L retorna o próprio "M x,y" cru, produz "LM x,y" inválido na
  // string final e o SVG aborta o render de TODOS os areas depois desse
  // (resultado visual: só o primeiro segmento fica preenchido).
  const areaPath = useMemo(() => {
    if (segments.length === 0) return null;
    const baseY = PAD.top + innerH;
    return segments
      .map((seg) => {
        if (!seg.includes(' L')) return ''; // ponto isolado — vira circle no render
        const m = /^M([\d.]+),([\d.]+)/.exec(seg);
        if (!m) return '';
        const startX = m[1]!;
        const last = seg.split(' L').pop();
        if (!last) return '';
        const [endX] = last.split(',');
        return `${seg} L${endX},${baseY} L${startX},${baseY} Z`;
      })
      .filter(Boolean)
      .join(' ');
  }, [segments, innerH, PAD.top]);

  // Hover state — guarda o índice E a largura real do SVG no momento do
  // hover. A largura é necessária pra converter coords do viewBox (`hovered.x`,
  // 0..320) em pixels físicos pro tooltip HTML (que não escala com o SVG).
  const [hover, setHover] = useState<{ idx: number; rectW: number } | null>(null);
  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (allXY.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const xVB = ((e.clientX - rect.left) / rect.width) * width;
    // Find nearest by x (in viewBox coordinates)
    let best = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < allXY.length; i++) {
      const d = Math.abs(allXY[i]!.x - xVB);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    setHover({ idx: best, rectW: rect.width });
  };
  const onLeave = () => setHover(null);
  const hoverIdx = hover?.idx ?? null;
  const renderedW = hover?.rectW ?? width;
  /** Converte X do viewBox pra pixels físicos (pra posicionar tooltip HTML). */
  const vbXToPx = (vbX: number) => (vbX / width) * renderedW;

  const { t } = useTranslation('common');
  const id = useMemo(() => `lc${Math.random().toString(36).slice(2, 8)}`, []);
  const hovered = hoverIdx != null ? allXY[hoverIdx] : null;
  const showTooltip = hovered && !Number.isNaN(hovered.y);

  if (points.length === 0) {
    return (
      <div
        className="grid w-full place-items-center text-zinc-600 text-[11px] font-mono"
        style={{ height }}
      >
        {t('common.no_data')}
      </div>
    );
  }

  // Container ocupa o card inteiro (`w-full`). O viewBox mantém um espaço
  // de coordenadas fixo (320×100) pra matemática dos paths ser previsível,
  // mas `preserveAspectRatio="none"` estica horizontalmente pra preencher.
  // Trade-off: a inclinação das linhas vira função da largura do card, mas
  // isso é o padrão esperado em dashboards de séries temporais (largura =
  // tempo).
  return (
    <div className="relative w-full" style={{ height }}>
      <svg
        width="100%"
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="block"
        onMouseMove={onMove}
        onMouseLeave={onLeave}
      >
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.30" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {areaPath && <path d={areaPath} fill={`url(#${id})`} />}
        {segments.map((seg, i) => {
          // Path com só "M x,y" (sem L) não desenha NADA em SVG — só
          // muda o cursor. Quando bucketização produz pontos isolados
          // (gap = 1, raro depois que o mínimo bate com o tick do agent,
          // mas ainda assim defensivo) precisamos render o ponto como
          // bolinha pequena pra o user enxergar que tem dado ali.
          if (!seg.includes(' L')) {
            const m = /^M([\d.]+),([\d.]+)/.exec(seg);
            if (!m) return null;
            return (
              <circle
                key={i}
                cx={m[1]}
                cy={m[2]}
                r="1.6"
                fill={color}
              />
            );
          }
          return (
            <path
              key={i}
              d={seg}
              fill="none"
              stroke={color}
              strokeWidth="1.5"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          );
        })}
        {showTooltip && (
          <>
            <line
              x1={hovered.x}
              y1={PAD.top}
              x2={hovered.x}
              y2={PAD.top + innerH}
              stroke={color}
              strokeWidth="0.7"
              strokeOpacity="0.4"
              strokeDasharray="2 2"
            />
            <circle cx={hovered.x} cy={hovered.y} r="3" fill={color} stroke="#0a0a0d" strokeWidth="1.5" />
          </>
        )}
      </svg>
      {showTooltip && (
        <div
          className="absolute pointer-events-none rounded px-2 py-1 text-[10.5px] font-mono bg-zinc-900/95 border hairline whitespace-nowrap z-10"
          style={{
            // Converte X do viewBox pra pixels da largura renderizada,
            // senão tooltip "amontoa" no canto esquerdo em cards largos.
            left: Math.min(renderedW - 100, Math.max(0, vbXToPx(hovered.x) - 40)),
            // Y já está em pixels da altura fixa (height) — SVG não estica
            // verticalmente porque definimos `height` explícito no <svg>.
            top: Math.max(0, hovered.y - 32),
          }}
        >
          <div className="text-zinc-100">
            {formatValue ? formatValue(hovered.p.v as number) : (hovered.p.v as number).toFixed(2)}
            {unit}
          </div>
          <div className="text-zinc-500 text-[9.5px]">
            {fmtTime(hovered.p.t, { hour: '2-digit', minute: '2-digit' })}
          </div>
        </div>
      )}
      {/* mini legend */}
      <div className="absolute bottom-0 left-0 right-0 flex justify-between text-[9.5px] font-mono text-zinc-600 px-1 pointer-events-none">
        <span>min {Number.isFinite(dataMin) ? dataMin.toFixed(1) : '—'}{unit}</span>
        <span>max {Number.isFinite(dataMax) ? dataMax.toFixed(1) : '—'}{unit}</span>
      </div>
    </div>
  );
}
