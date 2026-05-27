/**
 * Heurística pra escolher o filesystem "principal" pra exibição
 * resumida (KPI de disco em listas, banner do server-detail, etc).
 *
 * Estratégia:
 *   1. Se existe `/` (root), usa ele
 *   2. Senão, pega o filesystem com maior `totalKB`
 *
 * Mesma lógica usada pelo `alertRules` do backend pra detectar disco
 * cheio — manter sincronizado pra evitar divergência entre UI e alerta.
 */

export function pickMainFs(
  fs: { mount: string; totalKB: number; usedKB: number }[] | undefined,
): { mount: string; totalKB: number; usedKB: number } | null {
  if (!fs || fs.length === 0) return null;
  const root = fs.find((f) => f.mount === '/');
  if (root && root.totalKB > 0) return root;
  return [...fs].sort((a, b) => b.totalKB - a.totalKB)[0] ?? null;
}
