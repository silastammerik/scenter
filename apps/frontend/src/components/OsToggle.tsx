/**
 * Seletor Linux | Windows usado onde o sCenter mostra o comando de
 * instalação do agent (landing, adicionar servidor, reinstalar agent).
 */

import { useTranslation } from 'react-i18next';
import type { InstallOs } from '@/lib/api';

const OPTIONS: InstallOs[] = ['linux', 'windows'];

export function OsToggle({
  value,
  onChange,
  className = '',
}: {
  value: InstallOs;
  onChange: (os: InstallOs) => void;
  className?: string;
}) {
  const { t } = useTranslation('common', { keyPrefix: 'install_os' });
  return (
    <div
      role="radiogroup"
      aria-label={t('aria')}
      className={`inline-flex items-center rounded-md border hairline bg-white/[.02] p-0.5 font-mono text-[11px] ${className}`}
    >
      {OPTIONS.map((os) => {
        const active = os === value;
        return (
          <button
            key={os}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(os)}
            className={`px-2.5 h-6 rounded transition-colors ${
              active
                ? 'bg-white/[.08] text-[color:var(--accent)]'
                : 'text-zinc-500 hover:text-zinc-300'
            }`}
          >
            {t(os)}
          </button>
        );
      })}
    </div>
  );
}
