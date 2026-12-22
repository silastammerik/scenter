import type { Server, ServerDTO, ServerStatus } from '@repo/types';

import i18n from '@/i18n';

// PoC adapter from the real ServerDTO to the Server shape the existing
// dashboard components were built around. Fields the WHM API doesn't expose
// (provider, RAM, disk %, kernel, db, mta) are filled with placeholders so
// the UI doesn't blow up — they'll come from the SSH probe / agent later.
export function dtoToDisplay(dto: ServerDTO): Server {
  const snap = dto.latestSnapshot;
  // Agent instalado mas sem heartbeat dentro do threshold = OFFLINE. É o
  // estado mais crítico (servidor sumiu), então sobrepõe o status de saúde —
  // antes um offline com snapshot antigo aparecia 'ok' (verde) na lista.
  const offline = dto.agent.installed && !dto.agent.online;
  const status: ServerStatus = offline || dto.lastError ? 'crit' : snap ? 'ok' : 'idle';
  // load averages can exceed 1.0 on multi-core servers; clamping to 100 is
  // a reasonable display proxy until we know cpu count from a real probe.
  const cpu = snap?.loadAvg1 != null ? Math.min(100, Math.round(snap.loadAvg1 * 100)) : 0;

  let heart = i18n.t('common:time.never');
  if (dto.lastCheckedAt) {
    const ageSec = Math.max(0, Math.floor((Date.now() - new Date(dto.lastCheckedAt).getTime()) / 1000));
    if (ageSec < 5) heart = i18n.t('common:time.now');
    else if (ageSec < 60) heart = `${ageSec}s`;
    else if (ageSec < 3600) heart = `${Math.floor(ageSec / 60)}m`;
    else heart = `${Math.floor(ageSec / 3600)}h`;
  }

  return {
    // legado: o Server (mock) usa id numérico; o DTO real usa cuid. O
    // `id` deste objeto display não é mais consumido pra navegação —
    // mantemos 0 só pra satisfazer o tipo.
    id: 0,
    hostname: snap?.hostname ?? dto.hostname,
    short: dto.label,
    domain: dto.hostname,
    panel: {
      kind: 'cpanel',
      label: 'cPanel',
      version: snap?.cpanelVersion ?? '—',
    },
    provider: {
      id: dto.group ?? '',
      name: dto.group ?? '—',
      region: '—',
    },
    status,
    accounts: snap?.accountsTotal ?? 0,
    cpu,
    ram: 0,
    disk: 0,
    io: 0,
    uptime: 0,
    heart,
    ip: dto.hostname,
    ipPriv: '',
    sparkline: Array.from({ length: 16 }, () => 30 + Math.random() * 20),
    backup: {
      size: '—',
      at: '—',
      ok: !dto.lastError,
      dest: '—',
      lock: false,
      retention: '—',
    },
    cert: { days: 999 },
    os: snap?.osRelease ?? '—',
    kernel: snap?.kernel ?? '—',
    db: '—',
    mta: '—',
    license: { type: '—', expires: '—', status: 'ativa' },
  };
}

export function summarizeDiskGB(servers: ServerDTO[]): number {
  return servers.reduce((sum, s) => sum + (s.latestSnapshot?.diskUsedMB ?? 0), 0) / 1024;
}
