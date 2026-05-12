import type { ServerService } from '@repo/types';
import { getKeyServiceChips, type ChipState } from '@/lib/serviceChips';

const STATE_STYLE: Record<ChipState, { bg: string; text: string; ring: string; title: string }> = {
  ok:   { bg: 'bg-emerald-500/15', text: 'text-emerald-300', ring: 'ring-emerald-500/30', title: 'rodando' },
  down: { bg: 'bg-rose-500/15',    text: 'text-rose-300',    ring: 'ring-rose-500/30',    title: 'parado'  },
  na:   { bg: 'bg-zinc-700/40',    text: 'text-zinc-500',    ring: 'ring-zinc-500/20',    title: 'não instalado' },
};

export function ServiceChips({
  services,
  size = 'sm',
}: {
  services: ServerService[];
  size?: 'xs' | 'sm';
}) {
  const chips = getKeyServiceChips(services);
  const sizeCls = size === 'xs' ? 'h-4 px-1.5 text-[9.5px]' : 'h-5 px-1.5 text-[10.5px]';
  return (
    <div className="inline-flex flex-wrap gap-1">
      {chips.map((c) => {
        const s = STATE_STYLE[c.state];
        const tooltip =
          c.matched != null
            ? `${c.matched.displayName ?? c.matched.name} · ${s.title}`
            : `${c.label} · não instalado`;
        return (
          <span
            key={c.key}
            title={tooltip}
            className={`inline-flex items-center rounded ring-1 font-mono leading-none ${sizeCls} ${s.bg} ${s.text} ${s.ring}`}
          >
            {c.label}
          </span>
        );
      })}
    </div>
  );
}
