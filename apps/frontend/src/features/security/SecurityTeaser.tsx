// Teaser de segurança pro plano Free.
//
// Em vez do FeatureLocked seco ("recurso Pro"), mostra QUANTAS
// vulnerabilidades foram detectadas (número + severidade) sem revelar
// QUAIS — a isca que converte. Consome só /api/findings/summary (liberado
// pra qualquer plano); o detalhe (lista de CVEs, audit por servidor) segue
// trancado em `security.read`.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SecurityFindingsSummary } from '@repo/types';
import { api } from '@/lib/api';
import { FeatureLocked } from '@/components/FeatureGate';

export function SecurityTeaser() {
  const { t } = useTranslation('hubs', { keyPrefix: 'hardening.teaser' });
  const [summary, setSummary] = useState<SecurityFindingsSummary | null>(null);

  useEffect(() => {
    let alive = true;
    void api
      .findingsSummary()
      .then((s) => {
        if (alive) setSummary(s);
      })
      .catch(() => {
        /* silencioso: sem números, cai no texto genérico (body_clean) */
      });
    return () => {
      alive = false;
    };
  }, []);

  const total = summary?.total ?? 0;
  const critical = summary?.bySeverity.critical ?? 0;
  const high = summary?.bySeverity.high ?? 0;

  // Com vulnerabilidades → números reais (sem dizer QUAIS). Sem nenhuma (ou
  // enquanto carrega) → convite neutro pro upgrade.
  const body = total > 0 ? t('body', { count: total, critical, high }) : t('body_clean');

  return <FeatureLocked feature="security.read" title={t('title')} body={body} />;
}
