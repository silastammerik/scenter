/**
 * Aba "IPs" do ServerDetail — lista IPs do servidor (públicos, dedicados,
 * interface, netmask, status). Coletado via WHM/Plesk/DA API.
 */

import { useTranslation } from 'react-i18next';
import type { ServerDTO } from '@repo/types';
import { Badge, Card } from '@/components/ui';

export function ServerIPsTab({ snap }: { snap: NonNullable<ServerDTO['latestSnapshot']> }) {
  const { t } = useTranslation('server', { keyPrefix: 'ips_tab' });
  return (
    <Card className="overflow-hidden">
      <table className="w-full text-[12.5px]">
        <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
          <tr>
            {[
              t('table.ip'),
              t('table.public_ip'),
              t('table.interface'),
              t('table.netmask'),
              t('table.network'),
              t('table.main'),
              t('table.dedicated'),
              t('table.used'),
              t('table.active'),
            ].map((h, idx) => (
              <th key={idx} className="text-left font-medium px-3 py-2 border-b hairline whitespace-nowrap">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {snap.ips.map((i) => (
            <tr key={i.ip} className="border-b hairline last:border-b-0 hover:bg-white/[.02]">
              <td className="px-3 py-1.5 font-mono text-zinc-100">{i.ip}</td>
              <td className="px-3 py-1.5 font-mono text-zinc-300">{i.publicIp ?? '—'}</td>
              <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{i.interface ?? '—'}</td>
              <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{i.netmask ?? '—'}</td>
              <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{i.network ?? '—'}</td>
              <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{i.isMain ? t('yes') : t('no')}</td>
              <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{i.isDedicated ? t('yes') : t('no')}</td>
              <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{i.used ? t('yes') : t('no')}</td>
              <td className="px-3 py-1.5">
                {i.active ? (
                  <Badge tone="ok" mono>
                    {t('yes')}
                  </Badge>
                ) : (
                  <Badge tone="warn" mono>
                    {t('no')}
                  </Badge>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
