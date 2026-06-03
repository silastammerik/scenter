/**
 * Aba unificada do painel (cPanel/Plesk/DirectAdmin) — agrupa Contas
 * e versões PHP em uma única view com sub-abas internas. Mantém o
 * estilo dos componentes originais (`ServerAccountsTab`/`ServerPHPTab`)
 * inalterados; só os envolve. Em mobile o switch de sub-abas usa o
 * mesmo `<Tabs>` que já é `overflow-x-auto`, então não quebra layout.
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ServerDTO } from '@repo/types';
import { Tabs, type TabSpec } from '@/components/ui';
import { ServerAccountsTab } from './ServerAccountsTab';
import { ServerPHPTab } from './ServerPHPTab';

export function ServerPanelTab({
  snap,
  panelKind,
}: {
  snap: NonNullable<ServerDTO['latestSnapshot']>;
  panelKind: 'cpanel' | 'plesk' | 'directadmin' | null;
}) {
  void panelKind;
  const { t } = useTranslation('server', { keyPrefix: 'tabs' });
  const accountsCount = snap.accountsTotal ?? snap.accounts.length ?? 0;
  const phpCount = snap.phpVersions.length;
  const [sub, setSub] = useState<'accounts' | 'php'>('accounts');
  const subTabs: TabSpec[] = [
    { id: 'accounts', label: t('accounts'), count: accountsCount },
    { id: 'php', label: t('php'), count: phpCount },
  ];
  return (
    <div className="space-y-4">
      <Tabs tabs={subTabs} value={sub} onChange={(s) => setSub(s as 'accounts' | 'php')} />
      {sub === 'accounts' && <ServerAccountsTab snap={snap} />}
      {sub === 'php' && <ServerPHPTab snap={snap} />}
    </div>
  );
}
