/**
 * KPI compacto reutilizável — label + valor grande, com cor/borda por tom.
 * Usado nas telas de Backups e Monitoramento (e potencialmente outras
 * onde queremos mostrar contagens-resumo bem destacadas).
 */

export function KpiBox({
  label,
  value,
  tone,
}: {
  label: string;
  value: string | number;
  tone: 'ok' | 'bad' | 'neutral' | 'muted';
}) {
  const cls =
    tone === 'ok'
      ? 'border-emerald-500/30 bg-emerald-500/5 text-emerald-200'
      : tone === 'bad'
        ? 'border-rose-500/30 bg-rose-500/5 text-rose-200'
        : tone === 'muted'
          ? 'border-zinc-500/20 bg-white/[.02] text-zinc-400'
          : 'border-zinc-500/30 bg-white/[.03] text-zinc-200';
  return (
    <div className={`rounded-md border p-3 ${cls}`}>
      <div className="text-[11px] uppercase tracking-wider opacity-70 font-mono">{label}</div>
      <div className="text-[20px] font-medium mt-0.5">{value}</div>
    </div>
  );
}
