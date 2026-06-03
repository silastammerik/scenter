/**
 * Aba "DNS" do ServerDetail — lista zonas DNS coletadas via cPanel/Plesk/
 * DirectAdmin. Hoje escondida no MVP (dados continuam sendo coletados),
 * mas o componente segue funcional pra reativação rápida.
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ServerDTO } from '@repo/types';
import { Badge, Card } from '@/components/ui';

export function ServerDnsTab({ snap }: { snap: NonNullable<ServerDTO['latestSnapshot']> }) {
  const { t } = useTranslation('server', { keyPrefix: 'dns_tab' });
  const [filter, setFilter] = useState('');
  const filtered = snap.dnsZones.filter((z) => z.domain.toLowerCase().includes(filter.toLowerCase()));
  return (
    <Card className="overflow-hidden">
      <div className="px-4 h-11 flex items-center justify-between border-b hairline gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-[14px] font-medium">{t('title')}</h2>
          <Badge tone="neutral" mono>{snap.dnsZones.length}</Badge>
        </div>
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder={t('filter_placeholder')}
          className="h-7 rounded-md border hairline bg-white/[.02] px-2.5 text-[12px] text-zinc-100 placeholder:text-zinc-500 ring-accent w-72"
        />
      </div>
      <div className="overflow-auto max-h-[640px] nice-scroll">
        <table className="w-full text-[12.5px]">
          <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015] sticky top-0">
            <tr>
              <th className="text-left font-medium px-3 py-2 border-b hairline">{t('table.domain')}</th>
              <th className="text-left font-medium px-3 py-2 border-b hairline">{t('table.serial')}</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((z) => (
              <tr key={z.domain} className="border-b hairline last:border-b-0 hover:bg-white/[.02]">
                <td className="px-3 py-1.5 font-mono text-zinc-200">{z.domain}</td>
                <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-500">{z.serial ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
