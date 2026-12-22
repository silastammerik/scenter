/**
 * Catálogo central de features — descreve cada code com category +
 * description curta. Consumido por:
 *
 *   • Página Administração → Planos (UI pinta checkboxes agrupados por
 *     category, com tooltip de description).
 *   • Seed script (`scripts/seedPlans.ts`) pra montar FREE/PRO/FOUNDER.
 *   • Eventualmente, doc gerada por código (`/help/plans/features`).
 *
 * Convenção: code = `dominio.acao` (lowercase, dot-separated). Quando
 * adicionar feature nova, registre aqui PRIMEIRO — todo o resto usa
 * esse catálogo como verdade.
 *
 * Features `fromAddon: true` vivem em addons (cpanel/plesk), não em
 * planos. Aparecem na UI bloqueadas pra não confundir o admin tentando
 * incluí-las direto no plano.
 */
import type { FeatureCatalogEntry } from '@repo/types';
import { currentLocale, tr } from '@/lib/i18n';

export const FEATURE_CATALOG: readonly FeatureCatalogEntry[] = [
  // ── Agent / coleta base ─────────────────────────────────────────
  {
    code: 'agent.read',
    category: 'agent',
    description: 'Ver dados coletados pelo agent (CPU/RAM/disco/processos).',
    fromAddon: false,
  },
  {
    code: 'agent.install',
    category: 'agent',
    description: 'Instalar agent em um servidor.',
    fromAddon: false,
  },
  {
    code: 'agent.shell',
    category: 'agent',
    description: 'Rodar comandos shell ad-hoc via agent.',
    fromAddon: false,
  },
  {
    code: 'agent.shell.schedule',
    category: 'agent',
    description: 'Agendar comandos shell recorrentes via cron do sCenter.',
    fromAddon: false,
  },

  // ── Monitoring ───────────────────────────────────────────────────
  {
    code: 'monitoring.read',
    category: 'monitoring',
    description: 'Ver métricas históricas (load, CPU, RAM, disco).',
    fromAddon: false,
  },
  {
    code: 'monitoring.probes',
    category: 'monitoring',
    description: 'Proxy probes externos (ICMP/HTTP) com janela e uptime.',
    fromAddon: false,
  },

  // ── Alerts ───────────────────────────────────────────────────────
  {
    code: 'alerts.read',
    category: 'alerts',
    description: 'Alertas/thresholds (load, RAM, disco, ping, agent offline).',
    fromAddon: false,
  },

  // ── Security ─────────────────────────────────────────────────────
  {
    code: 'security.read',
    category: 'security',
    description: 'Audit de hardening + vulnerabilidades (CVE) por servidor.',
    fromAddon: false,
  },

  // ── Backups ──────────────────────────────────────────────────────
  {
    code: 'backups.read',
    category: 'backups',
    description: 'Vista consolidada de backups (cPanel/JetBackup, retenção, jobs).',
    fromAddon: false,
  },

  // ── cPanel addon ─────────────────────────────────────────────────
  {
    code: 'cpanel.whm',
    category: 'cpanel',
    description: 'WHM API: versão, contas, certs SSL, DNS, IPs.',
    fromAddon: true,
  },
  {
    code: 'cpanel.upgrade',
    category: 'cpanel',
    description: 'Botão "Atualizar cPanel" (upcp via agent).',
    fromAddon: true,
  },
  {
    code: 'cpanel.backups',
    category: 'cpanel',
    description: 'JetBackup + cPanel native backup collection.',
    fromAddon: true,
  },

  // ── Plesk addon ──────────────────────────────────────────────────
  {
    code: 'plesk.api',
    category: 'plesk',
    description: 'Plesk REST API: domínios, contas, SSO link.',
    fromAddon: true,
  },
  {
    code: 'plesk.upgrade',
    category: 'plesk',
    description: 'Plesk upgrade via agent.',
    fromAddon: true,
  },
  {
    code: 'plesk.backups',
    category: 'plesk',
    description: 'Coleta de backups do Plesk.',
    fromAddon: true,
  },

  // ── DirectAdmin addon ────────────────────────────────────────────
  {
    code: 'directadmin.api',
    category: 'directadmin',
    description: 'DirectAdmin API: domínios, contas, SSL.',
    fromAddon: true,
  },
  {
    code: 'directadmin.upgrade',
    category: 'directadmin',
    description: 'Atualizar DirectAdmin via agent.',
    fromAddon: true,
  },
  {
    code: 'directadmin.backups',
    category: 'directadmin',
    description: 'Coleta de backups do DirectAdmin.',
    fromAddon: true,
  },
];

/** Key de tradução de uma feature: `agent.shell.schedule` → `agent_shell_schedule`. */
export function featureI18nKey(code: string): string {
  return `backend-core:features.${code.replace(/\./g, '_')}`;
}

/**
 * Catálogo com as descrições no idioma pedido (default: o do request atual).
 * Textos em `backend-core.json` → `features.*`; o catálogo acima é a origem
 * pt-BR e o fallback.
 */
export function localizedFeatureCatalog(locale: string = currentLocale()): FeatureCatalogEntry[] {
  return FEATURE_CATALOG.map((f) => {
    const key = featureI18nKey(f.code);
    const text = tr(locale, key);
    return { ...f, description: text === key ? f.description : text };
  });
}

/** Wildcard especial — não consta no catálogo mas é válido em planos. */
export const WILDCARD_FEATURE = '*';

/** Set de códigos válidos pra validação de input. */
export const VALID_FEATURE_CODES: ReadonlySet<string> = new Set(
  FEATURE_CATALOG.map((f) => f.code),
);

/**
 * Plans considerados "core" — o sistema depende deles (seedPlans cria,
 * /signup usa pro/founder). Não podem ser deletados nem desativados
 * pela UI; podem ter preço/limites/features editados.
 */
export const CORE_PLAN_CODES: ReadonlySet<string> = new Set(['free', 'pro', 'founder']);

export function isValidFeature(code: string): boolean {
  return code === WILDCARD_FEATURE || VALID_FEATURE_CODES.has(code);
}
