/**
 * Barra compacta de utilização (CPU/RAM/Disco) usada nas tabelas de servidores
 * da home e do listing. Renderiza:
 *   • número de % monoespaçado em cima
 *   • barra horizontal de 4px com fill colorido por faixa:
 *     verde (<70) · amarelo (70-89) · vermelho (≥90)
 * `null` mostra um traço discreto — coleta ainda não disponível.
 */

export function UtilBar({ pct }: { pct: number | null | undefined }) {
  if (pct == null || !Number.isFinite(pct)) {
    return <span className="text-zinc-600 font-mono text-[11.5px]">—</span>;
  }
  const v = Math.max(0, Math.min(100, pct));
  const color = v >= 90 ? 'bg-rose-500' : v >= 70 ? 'bg-amber-500' : 'bg-emerald-500';
  const textColor = v >= 90 ? 'text-rose-300' : v >= 70 ? 'text-amber-300' : 'text-zinc-300';
  return (
    <div className="flex flex-col gap-1">
      <span className={`font-mono text-[11.5px] tabnum ${textColor}`}>{v.toFixed(0)}%</span>
      <div className="h-1 rounded-full bg-white/[.06] overflow-hidden">
        <div className={`h-full ${color}`} style={{ width: `${v}%` }} />
      </div>
    </div>
  );
}
