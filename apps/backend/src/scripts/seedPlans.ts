/**
 * Seed idempotente do catálogo de planos + addons.
 *
 * Roda sozinho via `pnpm tsx src/scripts/seedPlans.ts` ou via o boot do
 * backend (a função `ensureBillingCatalog()` é exportada e chamada de
 * `src/index.ts` no startup).
 *
 * Convenções:
 *   • Códigos de feature seguem `dominio.acao` (sem wildcards).
 *   • `founder` recebe wildcard `*` — o helper `hasFeature()` reconhece
 *     e libera tudo. Mais explícito que listar 30 features.
 *   • DDBR (workspace 1) ganha subscription founder com `lifetime: true`
 *     na primeira execução; reruns são no-op (subscription já existe).
 */

import { randomInt } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

// Catálogo de features — fonte de verdade. Quando criar feature nova:
//   1. Adicionar aqui no array correspondente
//   2. Aplicar `requireFeature('codigo')` na rota
//   3. Tratar no frontend via <FeatureGate>
const FREE_FEATURES = [
  'monitoring.read', // ver métricas do servidor (load/cpu/ram/disk)
  'agent.read', // ver dados que o agent reporta
  'agent.install', // instalar agent no servidor
  'alerts.read', // alertas/thresholds básicos — Free "útil de verdade"
] as const;

const PRO_FEATURES = [
  ...FREE_FEATURES,
  'agent.shell', // comandos shell custom via agent
  'agent.shell.schedule', // agendar shell via cron do sCenter
  'security.read', // audit de segurança
  'backups.read', // backups consolidados
  'monitoring.probes', // proxy probes (ping/HTTP)
] as const;

// Business = mesmas features do Pro, diferença é só escala (servidores
// ilimitados). Mantemos como alias explícito pra deixar claro no código
// que a fronteira de features Pro↔Business é intencionalmente igual.
const BUSINESS_FEATURES = PRO_FEATURES;

// Founder = wildcard. Não listamos features uma por uma porque o owner
// do sCenter precisa de tudo, inclusive features futuras.
const FOUNDER_FEATURES = ['*'] as const;

const CPANEL_ADDON_FEATURES = [
  'cpanel.whm', // WHM API probes (versão, contas, certs, DNS, IPs)
  'cpanel.upgrade', // botão "Atualizar cPanel"
  'cpanel.backups', // JetBackup + cPanel native backup collection
] as const;

const PLESK_ADDON_FEATURES = [
  'plesk.api',
  'plesk.upgrade',
  'plesk.backups',
] as const;

export async function ensureBillingCatalog() {
  // Padrão "ensure exists, never overwrite": o seed só popula linhas
  // **inexistentes**. Edições feitas pelo admin em /admin/plans (preço,
  // limite, features, etc.) permanecem entre restarts. Pra reset
  // explícito, use `prisma.plan.update` direto via script.
  const [, , , founder] = await Promise.all([
    prisma.plan.upsert({
      where: { code: 'free' },
      update: {},
      create: {
        code: 'free',
        name: 'Free',
        maxServers: 3,
        features: [...FREE_FEATURES],
        monthlyPriceCents: 0,
        publiclyListed: true,
        active: true,
      },
    }),
    prisma.plan.upsert({
      where: { code: 'pro' },
      update: {},
      create: {
        code: 'pro',
        name: 'Pro',
        maxServers: 20,
        features: [...PRO_FEATURES],
        monthlyPriceCents: 9990, // R$99,90/mês
        publiclyListed: true,
        active: true,
      },
    }),
    prisma.plan.upsert({
      where: { code: 'business' },
      update: {},
      create: {
        code: 'business',
        name: 'Business',
        maxServers: null, // ilimitado — diferencial do Pro é escala
        features: [...BUSINESS_FEATURES],
        monthlyPriceCents: 19990, // R$199,90/mês
        publiclyListed: true,
        active: true,
      },
    }),
    prisma.plan.upsert({
      where: { code: 'founder' },
      update: {},
      create: {
        code: 'founder',
        name: 'Founder',
        maxServers: null,
        features: [...FOUNDER_FEATURES],
        monthlyPriceCents: 0,
        publiclyListed: false,
        active: true,
      },
    }),
  ]);

  await Promise.all([
    prisma.addon.upsert({
      where: { code: 'cpanel' },
      update: {},
      create: {
        code: 'cpanel',
        name: 'cPanel Tools',
        scope: 'per_server',
        features: [...CPANEL_ADDON_FEATURES],
        active: true,
      },
    }),
    prisma.addon.upsert({
      where: { code: 'plesk' },
      update: {},
      create: {
        code: 'plesk',
        name: 'Plesk Tools',
        scope: 'per_server',
        features: [...PLESK_ADDON_FEATURES],
        active: true,
      },
    }),
  ]);

  // BillingSettings por-gateway + row global de trial. Migra os campos de
  // trial da row legada (abacatepay, ex-singleton) pro "_global" na 1ª
  // execução — sem sobrescrever config já existente.
  {
    const abacateRow = await prisma.billingSettings.findUnique({ where: { provider: 'abacatepay' } });
    if (!abacateRow) {
      await prisma.billingSettings.create({ data: { provider: 'abacatepay' } });
    }
    const stripeRow = await prisma.billingSettings.findUnique({ where: { provider: 'stripe' } });
    if (!stripeRow) {
      await prisma.billingSettings.create({ data: { provider: 'stripe' } });
    }
    const globalRow = await prisma.billingSettings.findUnique({ where: { provider: '_global'} });
    if (!globalRow) {
      await prisma.billingSettings.create({
        data: {
          provider: '_global',
          trialEnabled: abacateRow?.trialEnabled ?? false,
          trialDays: abacateRow?.trialDays ?? 14,
        },
      });
    }
  }

  // Backfill: faturas antigas sem número humano ganham um de 8 dígitos.
  {
    const pending = await prisma.invoice.findMany({
      where: { number: null },
      select: { id: true },
    });
    for (const inv of pending) {
      let number: string | null = null;
      for (let i = 0; i < 10; i++) {
        const cand = String(randomInt(10_000_000, 100_000_000));
        const clash = await prisma.invoice.findUnique({ where: { number: cand }, select: { id: true } });
        if (!clash) {
          number = cand;
          break;
        }
      }
      if (number) await prisma.invoice.update({ where: { id: inv.id }, data: { number } });
    }
    if (pending.length) console.log(`[seedPlans] backfill de número em ${pending.length} fatura(s)`);
  }

  // DDBR (workspace 1) entra como founder lifetime na primeira execução.
  // upsert por workspaceId garante idempotência — reruns não duplicam.
  const ddbr = await prisma.workspace.findUnique({ where: { id: 1 } });
  if (ddbr) {
    await prisma.workspaceSubscription.upsert({
      where: { workspaceId: 1 },
      update: {
        planId: founder.id,
        status: 'active',
        lifetime: true,
      },
      create: {
        workspaceId: 1,
        planId: founder.id,
        status: 'active',
        lifetime: true,
      },
    });
    // Mantém o legacy field `Workspace.plan` em dia pra qualquer código
    // antigo que ainda olhe pra lá. Depois que migrar tudo pra
    // `WorkspaceSubscription` a gente apaga essa coluna.
    if (ddbr.plan !== 'founder') {
      await prisma.workspace.update({
        where: { id: 1 },
        data: { plan: 'founder', serverLimit: null },
      });
    }
  }

  // eslint-disable-next-line no-console
  console.log('[seedPlans] catálogo OK — free / pro / business / founder + addons cpanel/plesk');
}

// Executa direto quando rodado via tsx.
const isDirectRun =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  process.argv[1].endsWith('seedPlans.ts');

if (isDirectRun) {
  ensureBillingCatalog()
    .catch((err) => {
      // eslint-disable-next-line no-console
      console.error('[seedPlans] falhou:', err);
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
}
