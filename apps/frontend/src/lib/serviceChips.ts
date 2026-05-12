import type { ServerService } from '@repo/types';

export type ChipState = 'ok' | 'down' | 'na';

export interface KeyServiceChip {
  key: string;
  label: string;
  state: ChipState;
  matched: ServerService | null;
}

// Service names vary across cPanel builds (e.g., `httpd` vs `apache_php_fpm`,
// `mysql` vs `mariadb`, `pure-ftpd` vs `proftpd`). We match by substring on a
// shortlist so the same chip works regardless of which package the server runs.
interface KeyServiceDef {
  key: string;
  label: string;
  matchers: string[];
}

const KEY_SERVICES: KeyServiceDef[] = [
  { key: 'web',    label: 'Web',     matchers: ['httpd', 'apache_php_fpm', 'apache'] },
  { key: 'db',     label: 'DB',      matchers: ['mariadb', 'mysql'] },
  { key: 'mail',   label: 'Mail',    matchers: ['exim'] },
  { key: 'imap',   label: 'IMAP',    matchers: ['dovecot', 'imapd', 'courier-imap'] },
  { key: 'dns',    label: 'DNS',     matchers: ['named', 'bind', 'pdns'] },
  { key: 'ftp',    label: 'FTP',     matchers: ['pure-ftpd', 'proftpd', 'ftpd'] },
  { key: 'cpanel', label: 'cPanel',  matchers: ['cpsrvd', 'cpaneld', 'cpanel_php_fpm'] },
  { key: 'queue',  label: 'Queue',   matchers: ['queueprocd', 'cpanellogd'] },
];

function findService(services: ServerService[], matchers: string[]): ServerService | null {
  for (const m of matchers) {
    const hit = services.find((s) => s.name.toLowerCase().includes(m));
    if (hit) return hit;
  }
  return null;
}

function chipState(svc: ServerService | null): ChipState {
  if (!svc) return 'na';
  if (svc.running) return 'ok';
  if (svc.installed) return 'down';
  return 'na';
}

export function getKeyServiceChips(services: ServerService[]): KeyServiceChip[] {
  return KEY_SERVICES.map((def) => {
    const matched = findService(services, def.matchers);
    return {
      key: def.key,
      label: def.label,
      state: chipState(matched),
      matched,
    };
  });
}

export interface ServiceCounts {
  running: number;
  down: number;
  total: number;
}

export function countServices(services: ServerService[]): ServiceCounts {
  let running = 0;
  let down = 0;
  for (const s of services) {
    if (s.running) running++;
    else if (s.installed) down++;
  }
  return { running, down, total: services.length };
}
