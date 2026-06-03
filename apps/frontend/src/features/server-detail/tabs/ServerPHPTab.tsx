/**
 * Aba "PHP" do ServerDetail — tabela das versões de PHP instaladas no
 * painel, com handler ativo e handlers disponíveis.
 */

import { useTranslation } from 'react-i18next';
import type { ServerDTO } from '@repo/types';
import { Badge, Card } from '@/components/ui';

export function ServerPHPTab({ snap }: { snap: NonNullable<ServerDTO['latestSnapshot']> }) {
  const { t } = useTranslation('server', { keyPrefix: 'php_tab' });
  return (
    <Card className="overflow-hidden">
      <div className="px-4 h-11 flex items-center justify-between border-b hairline">
        <div className="flex items-center gap-3">
          <h2 className="text-[14px] font-medium">{t('title')}</h2>
          <Badge tone="neutral" mono>
            {snap.phpVersions.length}
          </Badge>
        </div>
      </div>
      <table className="w-full text-[12.5px]">
        <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
          <tr>
            {[t('table.version'), t('table.current_handler'), t('table.available_handlers')].map((h, idx) => (
              <th key={idx} className="text-left font-medium px-3 py-2 border-b hairline">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {snap.phpVersions.map((p) => (
            <tr key={p.version} className="border-b hairline last:border-b-0 hover:bg-white/[.02]">
              <td className="px-3 py-1.5 font-mono text-zinc-100">{p.version}</td>
              <td className="px-3 py-1.5 font-mono text-zinc-300">{p.handler ?? '—'}</td>
              <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">
                {p.availableHandlers.length > 0 ? p.availableHandlers.join(', ') : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
