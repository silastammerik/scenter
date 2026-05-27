/**
 * Aba "Serviços" do ServerDetail — lista serviços systemd reportados pelo
 * agent. KPIs em cima (rodando / parados / não instalados) + tabela
 * detalhada (running, installed, monitored, enabled).
 */

import { useTranslation } from 'react-i18next';
import type { ServerDTO } from '@repo/types';
import { Badge, Card } from '@/components/ui';

export function ServerServicesTab({ snap }: { snap: NonNullable<ServerDTO['latestSnapshot']> }) {
  const { t } = useTranslation('server', { keyPrefix: 'services_tab' });
  const services = snap.services;
  const running = services.filter((s) => s.running);
  const installedNotRunning = services.filter((s) => s.installed && !s.running);
  const notInstalled = services.filter((s) => !s.installed);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-4">
        <Card className="p-3 text-center">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">{t('kpi_running')}</div>
          <div className="text-[26px] font-semibold tabnum text-emerald-400 mt-1">{running.length}</div>
        </Card>
        <Card className="p-3 text-center">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">{t('kpi_stopped')}</div>
          <div
            className={`text-[26px] font-semibold tabnum mt-1 ${
              installedNotRunning.length > 0 ? 'text-amber-400' : 'text-zinc-200'
            }`}
          >
            {installedNotRunning.length}
          </div>
        </Card>
        <Card className="p-3 text-center">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">{t('kpi_not_installed')}</div>
          <div className="text-[26px] font-semibold tabnum text-zinc-400 mt-1">{notInstalled.length}</div>
        </Card>
      </div>
      <Card className="overflow-hidden">
        <table className="w-full text-[12.5px]">
          <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
            <tr>
              {[
                t('table.service'),
                t('table.description'),
                t('table.running'),
                t('table.installed'),
                t('table.monitored'),
                t('table.enabled'),
              ].map((h, idx) => (
                <th key={idx} className="text-left font-medium px-3 py-2 border-b hairline whitespace-nowrap">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {services.map((s) => (
              <tr key={s.name} className="border-b hairline last:border-b-0 hover:bg-white/[.02]">
                <td className="px-3 py-1.5 font-mono text-zinc-100">{s.name}</td>
                <td className="px-3 py-1.5 text-zinc-400 text-[12px]">{s.displayName ?? '—'}</td>
                <td className="px-3 py-1.5">
                  {s.running ? (
                    <Badge tone="ok" mono>
                      {t('yes')}
                    </Badge>
                  ) : s.installed ? (
                    <Badge tone="warn" mono>
                      {t('no')}
                    </Badge>
                  ) : (
                    <span className="text-zinc-600 font-mono">—</span>
                  )}
                </td>
                <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{s.installed ? t('yes') : t('no')}</td>
                <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{s.monitored ? t('yes') : t('no')}</td>
                <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{s.enabled ? t('yes') : t('no')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
