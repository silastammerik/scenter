/**
 * Funções puras de distro e versão usadas pelos matchers de segurança.
 * Sem acesso a banco: dá pra testar e reusar em qualquer fonte.
 */

export interface DistroInfo {
  family: 'ubuntu' | 'rhel' | 'debian' | null;
  release: string | null; // codename (jammy, bookworm) ou elN
}

/**
 * Detecta família + release do `osRelease` retornado pelo agent.
 * Mapas embarcados — quando o Ubuntu/Debian lança release novo, adicionar
 * aqui.
 */
export function detectDistro(osRelease: string | null | undefined): DistroInfo {
  if (!osRelease) return { family: null, release: null };

  const ubuntu = /ubuntu\s+(\d+)\.(\d+)/i.exec(osRelease);
  if (ubuntu) {
    return {
      family: 'ubuntu',
      release: ubuntuCodename(parseInt(ubuntu[1]!, 10), parseInt(ubuntu[2]!, 10)),
    };
  }

  const debian = /debian(?:\s+gnu\/linux)?\s+(\d+)/i.exec(osRelease);
  if (debian) {
    return { family: 'debian', release: debianCodename(parseInt(debian[1]!, 10)) };
  }

  // RHEL family (Rocky / Alma / CentOS / Oracle / RHEL)
  const rhel = /(?:red\s*hat|rhel|almalinux|rocky|centos|oracle).*?(\d+)/i.exec(osRelease);
  if (rhel) {
    return { family: 'rhel', release: `el${rhel[1]}` };
  }

  return { family: null, release: null };
}

function ubuntuCodename(major: number, minor: number): string | null {
  // Codenames LTS + interim. Resolve a versão major.minor.
  const m: Record<string, string> = {
    '14.04': 'trusty',
    '16.04': 'xenial',
    '18.04': 'bionic',
    '20.04': 'focal',
    '22.04': 'jammy',
    '23.04': 'lunar',
    '23.10': 'mantic',
    '24.04': 'noble',
    '24.10': 'oracular',
    '25.04': 'plucky',
    '25.10': 'questing',
    '26.04': 'resolute',
  };
  return m[`${major}.${minor.toString().padStart(2, '0')}`] ?? null;
}

function debianCodename(major: number): string | null {
  const m: Record<number, string> = {
    9: 'stretch',
    10: 'buster',
    11: 'bullseye',
    12: 'bookworm',
    13: 'trixie',
    14: 'forky',
  };
  return m[major] ?? null;
}

/**
 * Comparador de versões pragmático — funciona em dpkg-style e rpm-style
 * em ~95% dos casos de hosting. Não é spec-compliant 100% (dpkg tem
 * casos com tilde, epoch, etc.), mas o pior caso é "trata como igual
 * quando deveria ser diferente" — gera no máximo finding redundante,
 * que o user pode marcar como ignored.
 *
 * Regras:
 *   • Epoch (`N:`) é stripado e comparado primeiro (numeric).
 *   • Resto é split em segmentos alternando dígitos/letras.
 *   • Dígitos comparam numericamente; letras lexicograficamente.
 *   • `~` é menor que tudo (Debian backports usam isso).
 */
export function compareVersions(a: string, b: string): number {
  if (a === b) return 0;
  const [aEpoch, aRest] = splitEpoch(a);
  const [bEpoch, bRest] = splitEpoch(b);
  if (aEpoch !== bEpoch) return aEpoch < bEpoch ? -1 : 1;
  return compareSegments(aRest, bRest);
}

function splitEpoch(v: string): [number, string] {
  const m = /^(\d+):(.*)$/.exec(v);
  if (m) return [parseInt(m[1]!, 10), m[2]!];
  return [0, v];
}

function compareSegments(a: string, b: string): number {
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    // Skip e cobrança especial de `~` — menor que tudo, inclusive vazio.
    const aChar = a[i];
    const bChar = b[j];
    if (aChar === '~' && bChar !== '~') return -1;
    if (bChar === '~' && aChar !== '~') return 1;

    // Block de dígitos
    if (aChar && /\d/.test(aChar) && bChar && /\d/.test(bChar)) {
      let aEnd = i;
      while (aEnd < a.length && /\d/.test(a[aEnd]!)) aEnd++;
      let bEnd = j;
      while (bEnd < b.length && /\d/.test(b[bEnd]!)) bEnd++;
      const aNum = parseInt(a.slice(i, aEnd), 10);
      const bNum = parseInt(b.slice(j, bEnd), 10);
      if (aNum !== bNum) return aNum < bNum ? -1 : 1;
      i = aEnd;
      j = bEnd;
      continue;
    }
    // Block de não-dígitos (separador ou alfa)
    if (aChar !== bChar) {
      if (!aChar) return -1;
      if (!bChar) return 1;
      return aChar < bChar ? -1 : 1;
    }
    i++;
    j++;
  }
  return 0;
}
