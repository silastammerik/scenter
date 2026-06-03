/**
 * Reconciliação one-shot dos planos core ao baseline canônico.
 *
 * O `seedPlans.ts` usa "ensure exists, never overwrite" pra preservar
 * edições feitas pelo admin em /admin/plans. O efeito colateral: linhas
 * que já existem no banco (free/pro criados antes desta redefinição)
 * NÃO recebem os novos valores. Este script força esse update uma vez.
 *
 * Rodar: `pnpm tsx src/scripts/reconcilePlans.ts`
 *
 * Idempotente — pode rodar de novo sem efeito colateral. Depois que o
 * baseline está aplicado, edições futuras no /admin/plans são preservadas
 * (este script é manual, não roda no boot).
 *
 * Baseline (jun/2026):
 *   • free     → 3 servidores, + alerts.read
 *   • pro      → R$99,90/mês, 20 servidores
 *   • business → R$199,90/mês, ilimitado (novo)
 *   • founder  → wildcard, interno (inalterado)
 */

import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const FREE_FEATURES = ['monitoring.read', 'agent.read', 'agent.install', 'alerts.read'];
const PRO_FEATURES = [
  ...FREE_FEATURES,
  'agent.shell',
  'agent.shell.schedule',
  'security.read',
  'backups.read',
  'monitoring.probes',
];

async function reconcilePlans() {
  // Só toca planos que já existem — criação de inexistentes é trabalho do
  // seed. `upsert` com create idêntico ao seed cobre o caso de banco vazio.
  await prisma.plan.upsert({
    where: { code: 'free' },
    update: { name: 'Free', maxServers: 3, features: FREE_FEATURES, monthlyPriceCents: 0, publiclyListed: true, active: true },
    create: { code: 'free', name: 'Free', maxServers: 3, features: FREE_FEATURES, monthlyPriceCents: 0, publiclyListed: true, active: true },
  });

  await prisma.plan.upsert({
    where: { code: 'pro' },
    update: { name: 'Pro', maxServers: 20, features: PRO_FEATURES, monthlyPriceCents: 9990, publiclyListed: true, active: true },
    create: { code: 'pro', name: 'Pro', maxServers: 20, features: PRO_FEATURES, monthlyPriceCents: 9990, publiclyListed: true, active: true },
  });

  await prisma.plan.upsert({
    where: { code: 'business' },
    update: { name: 'Business', maxServers: null, features: PRO_FEATURES, monthlyPriceCents: 19990, publiclyListed: true, active: true },
    create: { code: 'business', name: 'Business', maxServers: null, features: PRO_FEATURES, monthlyPriceCents: 19990, publiclyListed: true, active: true },
  });

  const plans = await prisma.plan.findMany({
    where: { code: { in: ['free', 'pro', 'business', 'founder'] } },
    orderBy: { monthlyPriceCents: 'asc' },
    select: { code: true, name: true, maxServers: true, monthlyPriceCents: true, publiclyListed: true, features: true },
  });

  // eslint-disable-next-line no-console
  console.log('[reconcilePlans] baseline aplicado:');
  for (const p of plans) {
    const price = p.monthlyPriceCents === 0 ? 'R$0' : `R$${(p.monthlyPriceCents / 100).toFixed(2)}`;
    const limit = p.maxServers === null ? '∞' : p.maxServers;
    // eslint-disable-next-line no-console
    console.log(`  • ${p.code.padEnd(9)} ${price.padEnd(10)} ${String(limit).padEnd(3)} srv  ${p.publiclyListed ? 'público' : 'interno'}  [${p.features.length} features]`);
  }
}

reconcilePlans()
  .catch((err) => {
    // eslint-disable-next-line no-console
    console.error('[reconcilePlans] falhou:', err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
