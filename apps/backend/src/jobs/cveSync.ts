/**
 * Loop horário de sync dos feeds de CVE.
 *
 * Comportamento:
 *   • Roda 60s após o boot (warmup — não bate em recursos externos no
 *     primeiro segundo).
 *   • Roda NVD (delta) + CISA KEV (full) em sequência.
 *   • Tolerante a falha — log do erro, próximo tick tenta de novo.
 *   • Sem overlap — se um tick demorar mais de 1h (caso patológico),
 *     o próximo só inicia depois.
 *
 * Backoff: nenhum. NVD pode falhar; espera próximo tick (1h é OK pra
 * "uma chance perdida" de feed de vulnerabilidade — CISA KEV mais
 * crítico, mas mesmo lá 1h não é fim do mundo).
 *
 * Frequência configurável via env `CVE_SYNC_INTERVAL_MS` (default 1h).
 */

import { syncCisaKev, syncCveNow, syncNvd } from '@/lib/cveFeeds';
import { syncDebian, syncRedHat, syncUbuntu } from '@/lib/distroAdvisories';
import { syncMsrc } from '@/lib/msrc';
import { getCveSettings } from '@/lib/cveSettings';
import { matchAllServers } from '@/lib/securityMatcher';

const BOOT_DELAY_MS = 60 * 1000;
const RECHECK_MS = 5 * 60 * 1000; // re-verifica settings a cada 5min

let running = false;
let timer: ReturnType<typeof setInterval> | null = null;
let nextRunAt = 0;

async function tick() {
  if (running) {
    console.warn('[cveSync] tick anterior ainda rodando — pulando');
    return;
  }
  // Respeita kill switch + intervalo configurado no admin.
  const settings = await getCveSettings();
  if (!settings.syncEnabled) {
    return;
  }
  if (Date.now() < nextRunAt) {
    return;
  }
  running = true;
  const t0 = Date.now();
  try {
    try {
      await syncNvd();
    } catch (err) {
      console.warn('[cveSync] NVD falhou:', err instanceof Error ? err.message : err);
    }
    try {
      await syncCisaKev();
    } catch (err) {
      console.warn('[cveSync] CISA KEV falhou:', err instanceof Error ? err.message : err);
    }
    try {
      await syncCveNow();
    } catch (err) {
      console.warn('[cveSync] cve.now falhou:', err instanceof Error ? err.message : err);
    }
    // Distro advisories — cada source independente, falha não bloqueia
    // as outras (mesmo padrão do NVD/KEV).
    try {
      await syncUbuntu();
    } catch (err) {
      console.warn('[cveSync] Ubuntu USN falhou:', err instanceof Error ? err.message : err);
    }
    try {
      await syncRedHat();
    } catch (err) {
      console.warn('[cveSync] RedHat Errata falhou:', err instanceof Error ? err.message : err);
    }
    try {
      await syncDebian();
    } catch (err) {
      console.warn('[cveSync] Debian DSA falhou:', err instanceof Error ? err.message : err);
    }
    // MSRC (Windows) — só baixa quando existe servidor Windows.
    try {
      await syncMsrc();
    } catch (err) {
      console.warn('[cveSync] MSRC falhou:', err instanceof Error ? err.message : err);
    }
    // Catálogo atualizado → re-match findings em todos os servidores
    // (CVEs/advisories novos podem fechar achados existentes ou abrir
    // novos sobre pacotes que já estão no banco).
    try {
      const r = await matchAllServers();
      console.log(`[cveSync] matcher rodou em ${r.scanned} servidores`);
    } catch (err) {
      console.warn('[cveSync] matcher falhou:', err instanceof Error ? err.message : err);
    }
    nextRunAt = Date.now() + settings.syncIntervalMin * 60_000;
    console.log(
      `[cveSync] tick concluído em ${Math.round((Date.now() - t0) / 1000)}s · próximo em ${settings.syncIntervalMin}min`,
    );
  } finally {
    running = false;
  }
}

export function startCveSyncLoop(): void {
  console.log('✓ cve sync loop agendado (settings do banco, recheck a cada 5min)');
  // Boot delay: dá margem pro Postgres/Redis/prisma estarem prontos.
  setTimeout(() => {
    void tick();
    // Re-verifica a cada 5min se está na hora de rodar (vs hardcode do
    // intervalo). Isso deixa o admin mudar o intervalo sem precisar
    // restart do backend.
    timer = setInterval(() => void tick(), RECHECK_MS);
  }, BOOT_DELAY_MS);
}

export function stopCveSyncLoop(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
