/**
 * Loop de sync das fontes de vulnerabilidade.
 *
 * Comportamento:
 *   • Roda 60s após o boot (warmup — não bate em recursos externos no
 *     primeiro segundo).
 *   • A cada 5 min pergunta ao registro de fontes o que está na hora.
 *     Cada fonte tem o seu intervalo (ver `lib/vuln/schedule.ts`):
 *
 *       NVD ............ 60 min  (delta)
 *       cve.now ........ 60 min  (delta)
 *       CISA KEV ....... 6 h     (arquivo completo)
 *       GHSA ........... 6 h     (delta)
 *       Advisories ..... 3 h     (USN / RHSA / DSA)
 *       MSRC ........... 6 h     (só com servidor Windows no painel)
 *       OSV ............ 6 h por servidor (inventário novo: na hora)
 *
 *     O intervalo geral do admin (`syncIntervalMin`, padrão 60) é o
 *     piso: nenhuma fonte roda mais vezes que isso.
 *   • A última execução de cada fonte vem do `CveIngestLog`, então um
 *     restart não dispara tudo de novo.
 *   • Tolerante a falha — a fonte que falhou é tentada de novo no
 *     intervalo geral; as outras seguem.
 *   • Sem overlap — o registro recusa execução concorrente.
 */

import { getCveSettings } from '@/lib/cveSettings';
import { runSources } from '@/lib/vuln/sourceRegistry';

const BOOT_DELAY_MS = 60 * 1000;
const RECHECK_MS = 5 * 60 * 1000; // re-verifica settings a cada 5min

let timer: ReturnType<typeof setInterval> | null = null;

async function tick() {
  try {
    // Respeita o kill switch geral do admin.
    const settings = await getCveSettings();
    if (!settings.syncEnabled) return;
    const t0 = Date.now();
    const ran = await runSources();
    if (ran === null) {
      console.warn('[cveSync] execução anterior ainda rodando — pulando');
      return;
    }
    const catalog = ran.filter((k) => k !== 'osv');
    if (catalog.length > 0) {
      console.log(
        `[cveSync] ${catalog.join(', ')} em ${Math.round((Date.now() - t0) / 1000)}s`,
      );
    }
  } catch (err) {
    console.warn('[cveSync] tick falhou:', err instanceof Error ? err.message : err);
  }
}

export function startCveSyncLoop(): void {
  console.log('✓ cve sync loop agendado (intervalo por fonte, recheck a cada 5min)');
  // Boot delay: dá margem pro Postgres/Redis/prisma estarem prontos.
  setTimeout(() => {
    void tick();
    // Re-verifica a cada 5min o que está na hora. Isso deixa o admin
    // mudar intervalo e fontes sem precisar restart do backend.
    timer = setInterval(() => void tick(), RECHECK_MS);
  }, BOOT_DELAY_MS);
}

export function stopCveSyncLoop(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
