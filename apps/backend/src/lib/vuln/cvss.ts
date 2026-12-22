/**
 * Score base do CVSS v3.0/v3.1 a partir do vetor.
 *
 * O OSV entrega só o vetor ("CVSS:3.1/AV:N/AC:L/..."), não o número.
 * Fórmula da especificação FIRST (seção 7.1 do CVSS v3.1).
 */

const AV: Record<string, number> = { N: 0.85, A: 0.62, L: 0.55, P: 0.2 };
const AC: Record<string, number> = { L: 0.77, H: 0.44 };
const UI: Record<string, number> = { N: 0.85, R: 0.62 };
const CIA: Record<string, number> = { H: 0.56, L: 0.22, N: 0 };
const PR_UNCHANGED: Record<string, number> = { N: 0.85, L: 0.62, H: 0.27 };
const PR_CHANGED: Record<string, number> = { N: 0.85, L: 0.68, H: 0.5 };

/** "Roundup" da especificação: menor número com 1 casa decimal ≥ x. */
function roundUp(x: number): number {
  const i = Math.round(x * 100_000);
  if (i % 10_000 === 0) return i / 100_000;
  return (Math.floor(i / 10_000) + 1) / 10;
}

/** Devolve o score base (0.0–10.0) ou null se o vetor não for CVSS v3 válido. */
export function cvss3BaseScore(vector: string | null | undefined): number | null {
  if (!vector || !/^CVSS:3\.[01]\//.test(vector)) return null;
  const m: Record<string, string> = {};
  for (const part of vector.split('/').slice(1)) {
    const [k, v] = part.split(':');
    if (k && v) m[k] = v;
  }
  const scopeChanged = m.S === 'C';
  if (m.S !== 'C' && m.S !== 'U') return null;
  const av = AV[m.AV ?? ''];
  const ac = AC[m.AC ?? ''];
  const ui = UI[m.UI ?? ''];
  const pr = (scopeChanged ? PR_CHANGED : PR_UNCHANGED)[m.PR ?? ''];
  const c = CIA[m.C ?? ''];
  const i = CIA[m.I ?? ''];
  const a = CIA[m.A ?? ''];
  if ([av, ac, ui, pr, c, i, a].some((x) => x === undefined)) return null;

  const iss = 1 - (1 - c!) * (1 - i!) * (1 - a!);
  const impact = scopeChanged
    ? 7.52 * (iss - 0.029) - 3.25 * Math.pow(iss - 0.02, 15)
    : 6.42 * iss;
  if (impact <= 0) return 0;
  const exploitability = 8.22 * av! * ac! * pr! * ui!;
  return scopeChanged
    ? roundUp(Math.min(1.08 * (impact + exploitability), 10))
    : roundUp(Math.min(impact + exploitability, 10));
}

/** Mesma faixa usada no catálogo de CVE: critical ≥9, high ≥7, medium ≥4, low >0. */
export function severityFromScore(score: number | null | undefined): string | null {
  if (score === null || score === undefined) return null;
  if (score >= 9) return 'critical';
  if (score >= 7) return 'high';
  if (score >= 4) return 'medium';
  if (score > 0) return 'low';
  return 'none';
}

/** Normaliza rótulos textuais de distro/GitHub pra escala do sCenter. */
export function normalizeSeverityLabel(label: string | null | undefined): string | null {
  switch ((label ?? '').trim().toLowerCase()) {
    case 'critical':
      return 'critical';
    case 'high':
    case 'important':
      return 'high';
    case 'medium':
    case 'moderate':
      return 'medium';
    case 'low':
    case 'negligible':
      return 'low';
    default:
      return null;
  }
}
