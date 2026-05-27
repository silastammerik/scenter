/**
 * Backfill manual dos feeds de CVE.
 *
 * Uso:
 *   pnpm tsx src/scripts/cveBackfill.ts                  # 365 dias atrás
 *   pnpm tsx src/scripts/cveBackfill.ts --days 30        # 30 dias
 *   pnpm tsx src/scripts/cveBackfill.ts --kev-only       # só CISA KEV
 *   pnpm tsx src/scripts/cveBackfill.ts --nvd-only       # só NVD
 *
 * Defaults: roda NVD (365d) + CISA KEV. KEV é fixo (catálogo inteiro).
 *
 * Tempo estimado:
 *   • Sem NVD_API_KEY: 15-25 min pros 365 dias (rate limit 5/30s).
 *   • Com key: 2-3 min.
 *   • KEV: <10s sempre.
 */

import { PrismaClient } from '@prisma/client';
import { syncCisaKev, syncNvd } from '@/lib/cveFeeds';
import { syncDebian, syncRedHat, syncUbuntu } from '@/lib/distroAdvisories';

const prisma = new PrismaClient();

interface Args {
  days: number;
  nvd: boolean;
  kev: boolean;
  ubuntu: boolean;
  rhel: boolean;
  debian: boolean;
}

function parseArgs(): Args {
  const argv = process.argv.slice(2);
  const args: Args = { days: 365, nvd: true, kev: true, ubuntu: true, rhel: true, debian: true };
  // Flags `--<source>-only` desativam todos os outros.
  type BoolKey = 'nvd' | 'kev' | 'ubuntu' | 'rhel' | 'debian';
  const onlyFlag = (s: BoolKey) => {
    args.nvd = args.kev = args.ubuntu = args.rhel = args.debian = false;
    args[s] = true;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--days') args.days = parseInt(argv[++i] || '365', 10);
    else if (a === '--nvd-only') onlyFlag('nvd');
    else if (a === '--kev-only') onlyFlag('kev');
    else if (a === '--ubuntu-only') onlyFlag('ubuntu');
    else if (a === '--rhel-only') onlyFlag('rhel');
    else if (a === '--debian-only') onlyFlag('debian');
    else if (a === '--distro-only') {
      args.nvd = args.kev = false;
      args.ubuntu = args.rhel = args.debian = true;
    }
  }
  return args;
}

async function run(name: string, fn: () => Promise<void>): Promise<void> {
  const t0 = Date.now();
  console.log(`[cveBackfill] ${name}...`);
  try {
    await fn();
    console.log(`[cveBackfill] ${name} ok em ${Math.round((Date.now() - t0) / 1000)}s`);
  } catch (err) {
    console.error(`[cveBackfill] ${name} FAIL:`, err);
  }
}

async function main() {
  const args = parseArgs();
  const apiKey = process.env.NVD_API_KEY?.trim();
  console.log(
    `[cveBackfill] start · days=${args.days} nvd=${args.nvd} kev=${args.kev} ubuntu=${args.ubuntu} rhel=${args.rhel} debian=${args.debian} apiKey=${apiKey ? 'set' : 'none'}`,
  );

  if (args.nvd) await run('NVD', () => syncNvd({ sinceDaysBack: args.days }));
  if (args.kev) await run('CISA KEV', () => syncCisaKev());
  if (args.ubuntu) await run('Ubuntu USN', () => syncUbuntu({ sinceDaysBack: args.days }));
  if (args.rhel) await run('RedHat Errata', () => syncRedHat({ sinceDaysBack: args.days }));
  if (args.debian) await run('Debian DSA', () => syncDebian());

  const [cves, kev, advs] = await Promise.all([
    prisma.cve.count(),
    prisma.cve.count({ where: { inCisaKev: true } }),
    prisma.distroAdvisory.groupBy({ by: ['source'], _count: { _all: true } }),
  ]);
  console.log(`[cveBackfill] resumo · cves=${cves} kev=${kev}`);
  for (const g of advs) {
    console.log(`[cveBackfill]   advisories[${g.source}]=${g._count._all}`);
  }
}

main()
  .catch((err) => {
    // eslint-disable-next-line no-console
    console.error('[cveBackfill] fail:', err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
