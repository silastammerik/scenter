import i18n from '@/i18n';

/**
 * Rótulo de um check de segurança. O agent Linux já manda o rótulo pronto;
 * o agent Windows manda em inglês, então os ids `win_*` são traduzidos aqui
 * (caindo no rótulo do agent quando o id ainda não tem tradução).
 */
export function securityCheckLabel(check: { id: string; label: string }): string {
  if (!check.id.startsWith('win_')) return check.label;
  return i18n.t(`server:security_tab.windows_checks.${check.id}`, { defaultValue: check.label });
}
