/**
 * Trust strip — uma linha discreta abaixo do form de auth.
 *
 * Mostra cadeado + IP + nota de auditoria num formato compacto e sem
 * card próprio. Renderizado dentro de um wrapper que põe a linha
 * grudada visualmente ao form (mesmo width, alinhamento mono).
 */

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { I } from '@/components/icons';
import { api } from '@/lib/api';

export function SecurityTrust() {
  const { t } = useTranslation('auth');
  const [ip, setIp] = useState<string | null>(null);
  const [resolved, setResolved] = useState(false);
  const isSecure =
    typeof location !== 'undefined' &&
    (location.protocol === 'https:' || location.hostname === 'localhost');

  useEffect(() => {
    let cancelled = false;
    api
      .whoami()
      .then((r) => {
        if (!cancelled) {
          setIp(r.ip);
          setResolved(true);
        }
      })
      .catch(() => {
        if (!cancelled) setResolved(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="mt-5 flex items-center justify-center gap-2 text-[10.5px] font-mono text-zinc-500 leading-tight">
      <I.Lock size={10} className={isSecure ? 'text-emerald-400' : 'text-amber-400'} />
      <span className={isSecure ? 'text-emerald-400/90' : 'text-amber-400/90'}>
        {isSecure ? t('trust.tls_on') : t('trust.tls_off')}
      </span>
      <span className="text-zinc-700">·</span>
      <span title={t('trust.tooltip_ip') ?? undefined}>
        {resolved ? (
          <>
            {t('trust.ip')} <span className="text-zinc-300">{ip ?? '—'}</span>
          </>
        ) : (
          <span className="text-zinc-600">{t('trust.resolving')}</span>
        )}
      </span>
      <span className="text-zinc-700">·</span>
      <span title={t('trust.tooltip_audited') ?? undefined}>
        {t('trust.audited')}
      </span>
    </div>
  );
}
