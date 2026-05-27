/**
 * Formatadores de unidades reutilizáveis pra UI — uptime de servidor e
 * tamanho de memória/disco em KB. Vivem fora dos componentes pra serem
 * importados de qualquer feature.
 */

export function fmtUptime(sec: number | null): string {
  if (sec == null) return '—';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export function fmtKB(kb: number | null): string {
  if (kb == null) return '—';
  if (kb >= 1024 * 1024) return `${(kb / 1024 / 1024).toFixed(1)} GB`;
  if (kb >= 1024) return `${(kb / 1024).toFixed(0)} MB`;
  return `${kb} KB`;
}
