/**
 * Tabela de estilos pra cada status de check do hardening audit.
 * Compartilhado entre:
 *   - `ServerSecurityTab` (aba do servidor — SecurityCountCard + SecurityCheckRow)
 *   - `SecurityScreen` (página global /security)
 *
 * "fail" foi renomeado pra "vulnerável" no label visível — termo certo
 * pra dar urgência sem confundir com erro operacional.
 */

import type { SecurityCheckStatus } from '@repo/types';

import i18n from '@/i18n';

export const SECURITY_STATUS_STYLES: Record<
  SecurityCheckStatus,
  { label: string; border: string; bg: string; text: string }
> = {
  pass: {
    // Getter: traduz na hora do uso (render), não congela no import.
    get label() {
      return i18n.t('common:security_status.pass');
    },
    border: 'border-emerald-500/30',
    bg: 'bg-emerald-500/10',
    text: 'text-emerald-200',
  },
  fail: {
    get label() {
      return i18n.t('common:security_status.fail');
    },
    border: 'border-rose-500/30',
    bg: 'bg-rose-500/10',
    text: 'text-rose-200',
  },
  warn: {
    get label() {
      return i18n.t('common:security_status.warn');
    },
    border: 'border-amber-500/30',
    bg: 'bg-amber-500/10',
    text: 'text-amber-200',
  },
  unknown: {
    get label() {
      return i18n.t('common:security_status.unknown');
    },
    border: 'border-zinc-500/30',
    bg: 'bg-white/[.03]',
    text: 'text-zinc-300',
  },
};
