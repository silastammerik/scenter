import type { ServerService } from '@repo/types';
import { useTranslation } from 'react-i18next';
import { getKeyServiceChips, type ChipState } from '@/lib/serviceChips';

const STATE_STYLE: Record<ChipState, { bg: string; text: string; ring: string }> = {
  ok:   { bg: 'bg-emerald-500/15', text: 'text-emerald-300', ring: 'ring-emerald-500/30' },
  down: { bg: 'bg-rose-500/15',    text: 'text-rose-300',    ring: 'ring-rose-500/30' },
  na:   { bg: 'bg-zinc-700/40',    text: 'text-zinc-500',    ring: 'ring-zinc-500/20' },
};

export function ServiceChips({
  services,
  size = 'sm',
}: {
  services: ServerService[];
  size?: 'xs' | 'sm';
}) {
  const { t } = useTranslation('common');
  const chips = getKeyServiceChips(services);
  const sizeCls = size === 'xs' ? 'h-4 px-1.5 text-[9.5px]' : 'h-5 px-1.5 text-[10.5px]';
  return (
    <div className="inline-flex flex-wrap gap-1">
      {chips.map((c) => {
        const s = STATE_STYLE[c.state];
        const tooltip =
          c.matched != null
            ? `${c.matched.displayName ?? c.matched.name} · ${t(`service_state.${c.state}`)}`
            : `${c.label} · ${t('service_state.na')}`;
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
