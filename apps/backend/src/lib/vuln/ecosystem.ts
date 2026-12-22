/**
 * Mapeia o /etc/os-release pro nome de ecossistema que o OSV espera.
 *
 * Nomes conferidos na especificação (https://ossf.github.io/osv-schema/,
 * "Defined ecosystems") e em consultas reais à API:
 *
 *   Debian 12            → "Debian:12"            (nome = pacote-fonte)
 *   Ubuntu 22.04 LTS     → "Ubuntu:22.04:LTS"     (":LTS" obrigatório em LTS)
 *   Ubuntu 23.10         → "Ubuntu:23.10"
 *   AlmaLinux 9.x        → "AlmaLinux:9"
 *   Rocky Linux 9.x      → "Rocky Linux:9"
 *   Alpine 3.18.x        → "Alpine:v3.18"         (prefixo "v" obrigatório)
 *   RHEL 9.x             → "Red Hat:enterprise_linux:9::baseos" + "::appstream"
 *   openSUSE Leap 15.5   → "openSUSE:Leap 15.5"
 *
 * Fora: CentOS, Oracle, Amazon, Fedora e CloudLinux não têm ecossistema
 * no OSV. SLES fica de fora porque o OSV separa por módulo instalado
 * ("SUSE:Linux Enterprise Module for Basesystem 15 SP5"), que o agent
 * não informa.
 *
 * A API valida só o prefixo: um sufixo errado devolve lista vazia sem
 * erro, e um prefixo desconhecido derruba o lote inteiro com 400. Por
 * isso só devolvemos nomes desta tabela.
 */

import type { OsInfo } from '@/lib/vuln/types';

export interface OsvEcosystem {
  /** Um ou mais ecossistemas a consultar (RHEL tem dois fluxos de repositório). */
  ecosystems: string[];
  /**
   * Por qual nome consultar: `source` = só o pacote-fonte (deb/apk);
   * `both` = fonte E binário (rpm: AlmaLinux lista binários, Rocky lista fontes).
   */
  names: 'source' | 'both';
}

/** Extrai id + versão de um PRETTY_NAME quando o agent antigo só manda isso. */
export function parsePrettyName(pretty: string | null | undefined): {
  id: string | null;
  versionId: string | null;
} {
  const p = (pretty ?? '').trim();
  if (!p) return { id: null, versionId: null };
  const version = (re: RegExp): string | null => re.exec(p)?.[1] ?? null;
  if (/ubuntu/i.test(p)) return { id: 'ubuntu', versionId: version(/(\d+\.\d+)/) };
  if (/debian/i.test(p)) return { id: 'debian', versionId: version(/(\d+)/) };
  if (/almalinux/i.test(p)) return { id: 'almalinux', versionId: version(/(\d+(?:\.\d+)?)/) };
  if (/rocky/i.test(p)) return { id: 'rocky', versionId: version(/(\d+(?:\.\d+)?)/) };
  if (/alpine/i.test(p)) return { id: 'alpine', versionId: version(/(\d+\.\d+(?:\.\d+)?)/) };
  if (/red\s*hat enterprise linux/i.test(p)) {
    return { id: 'rhel', versionId: version(/(\d+(?:\.\d+)?)/) };
  }
  if (/opensuse leap/i.test(p)) {
    return { id: 'opensuse-leap', versionId: version(/(\d+\.\d+)/) };
  }
  return { id: null, versionId: null };
}

export function osvEcosystemFor(os: OsInfo): OsvEcosystem | null {
  let id = (os.id ?? '').trim().toLowerCase();
  let versionId = (os.versionId ?? '').trim().replace(/^"|"$/g, '');
  if (!id || !versionId) {
    const parsed = parsePrettyName(os.prettyName);
    if (!id) id = parsed.id ?? '';
    if (!versionId) versionId = parsed.versionId ?? '';
  }
  if (!id || !versionId) return null;

  const major = /^(\d+)/.exec(versionId)?.[1];
  const majorMinor = /^(\d+\.\d+)/.exec(versionId)?.[1];

  switch (id) {
    case 'debian':
      return major ? { ecosystems: [`Debian:${major}`], names: 'source' } : null;
    case 'ubuntu': {
      const m = /^(\d+)\.(\d+)/.exec(versionId);
      if (!m) return null;
      const year = parseInt(m[1]!, 10);
      const month = m[2]!.padStart(2, '0');
      // LTS = abril de ano par (14.04, 16.04, …, 24.04, 26.04).
      const lts = month === '04' && year % 2 === 0;
      return {
        ecosystems: [`Ubuntu:${year}.${month}${lts ? ':LTS' : ''}`],
        names: 'source',
      };
    }
    case 'almalinux':
      return major ? { ecosystems: [`AlmaLinux:${major}`], names: 'both' } : null;
    case 'rocky':
      return major ? { ecosystems: [`Rocky Linux:${major}`], names: 'both' } : null;
    case 'rhel':
      return major
        ? {
            ecosystems: [
              `Red Hat:enterprise_linux:${major}::baseos`,
              `Red Hat:enterprise_linux:${major}::appstream`,
            ],
            names: 'both',
          }
        : null;
    case 'alpine':
      return majorMinor ? { ecosystems: [`Alpine:v${majorMinor}`], names: 'source' } : null;
    case 'opensuse-leap':
      return majorMinor ? { ecosystems: [`openSUSE:Leap ${majorMinor}`], names: 'both' } : null;
    default:
      return null;
  }
}
