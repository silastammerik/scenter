import { useMemo, useState } from 'react';
import type { HistoryPoint } from '@repo/types';

interface LineChartProps {
  points: HistoryPoint[];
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

  // Area path: take the longest contiguous segment for the area fill.
  const areaPath = useMemo(() => {
    if (segments.length === 0) return null;
    // Build area from the FIRST valid segment, going from baseline → up → down.
    // Multiple disjoint segments each get their own area triangle.
    return segments
      .map((seg) => {
        const m = /^M([\d.]+),([\d.]+)/.exec(seg);
        if (!m) return '';
        const startX = m[1]!;
        const last = seg.split(' L').pop();
        if (!last) return '';
        const [endX] = last.split(',');
        const baseY = PAD.top + innerH;
        return `${seg} L${endX},${baseY} L${startX},${baseY} Z`;
      })
      .join(' ');
  }, [segments, innerH, PAD.top]);

  // Hover state — show value at the nearest x.
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (allXY.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * width;
    // Find nearest by x
    let best = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < allXY.length; i++) {
      const d = Math.abs(allXY[i]!.x - x);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    setHoverIdx(best);
  };
  const onLeave = () => setHoverIdx(null);

  const id = useMemo(() => `lc${Math.random().toString(36).slice(2, 8)}`, []);
  const hovered = hoverIdx != null ? allXY[hoverIdx] : null;
  const showTooltip = hovered && !Number.isNaN(hovered.y);

  if (points.length === 0) {
    return (
      <div
        className="grid place-items-center text-zinc-600 text-[11px] font-mono"
        style={{ width, height }}
      >
        sem dados
      </div>
    );
  }

  return (
    <div className="relative inline-block" style={{ width }}>
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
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
        {segments.map((seg, i) => (
          <path
            key={i}
            d={seg}
            fill="none"
            stroke={color}
            strokeWidth="1.5"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}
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
            left: Math.min(width - 100, Math.max(0, hovered.x - 40)),
            top: Math.max(0, hovered.y - 32),
          }}
        >
          <div className="text-zinc-100">
            {formatValue ? formatValue(hovered.p.v as number) : (hovered.p.v as number).toFixed(2)}
            {unit}
          </div>
          <div className="text-zinc-500 text-[9.5px]">
            {new Date(hovered.p.t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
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
