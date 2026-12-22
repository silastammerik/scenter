/**
 * Registry centralizado das regras de alerta.
 *
 * Cada entrada declara:
 *   - id           — identificador estável (chave do AlertRuleConfig)
 *   - category     — agrupamento na UI (resources / security / updates / etc)
 *   - defaultEnabled — quando o user não tem override, a regra roda?
 *   - params       — parâmetros tunáveis com tipo + default + bounds
 *
 * As IMPLEMENTAÇÕES (funções `evaluate*`) continuam em alertRules.ts —
 * separar o registry mantém este módulo livre de import circular e
 * permite que o frontend importe só os METADADOS (via API) sem puxar
 * código de evaluator.
 *
 * Quando adicionar regra nova:
 *   1. Registrar id em `@repo/types.AlertRuleId`
 *   2. Escrever evaluator em `alertRules.ts` aceitando `params` tipado
 *   3. Adicionar entrada aqui
 */
import type { AlertRuleId } from '@repo/types';
import { currentLocale, tr } from '@/lib/i18n';

export type ParamType = 'percent' | 'minutes' | 'days' | 'ratio' | 'count';

export interface ParamDef {
  type: ParamType;
  default: number;
  min: number;
  max: number;
  /** Texto curto pra UI (i18n já tem suporte; aqui guardamos chave/string fallback). */
  label: string;
  /** Sufixo visual (%, min, dias, ×). */
  unit: string;
}

export interface RuleDef {
  id: AlertRuleId;
  /** Categoria pra agrupar na UI. */
  category: 'resources' | 'availability' | 'security' | 'updates' | 'cpanel';
  /** Severidade default da regra (algumas têm crítica E warning separadas — duas
   *  entradas). */
  severity: 'info' | 'warning' | 'critical';
  /** Roda por default quando workspace ainda não customizou. */
  defaultEnabled: boolean;
  /** Label curto pro card na UI (fallback quando i18n não tem a key). */
  label: string;
  /** Descrição completa do que a regra detecta + quando dispara. */
  description: string;
  /** Parâmetros tunáveis. Quando vazio, a regra não tem threshold customizável. */
  params: Record<string, ParamDef>;
}

export const ALERT_RULE_REGISTRY: Record<AlertRuleId, RuleDef> = {
  disk_critical: {
    id: 'disk_critical',
    category: 'resources',
    severity: 'critical',
    defaultEnabled: true,
    label: 'Disco principal quase cheio',
    description:
      'Dispara quando o filesystem principal (/) passa do limite crítico. Disco cheio para serviços que escrevem (cPanel, MySQL, logs). Severidade: crítica.',
    params: {
      thresholdPct: { type: 'percent', default: 90, min: 50, max: 99, label: 'Limite (%)', unit: '%' },
    },
  },
  disk_high: {
    id: 'disk_high',
    category: 'resources',
    severity: 'warning',
    defaultEnabled: true,
    label: 'Disco principal em uso elevado',
    description:
      'Aviso antecipado quando o filesystem principal passa do limite alto (default 75%). Dá tempo de limpar/expandir antes de virar crítico.',
    params: {
      thresholdPct: { type: 'percent', default: 75, min: 30, max: 95, label: 'Limite (%)', unit: '%' },
    },
  },
  disk_other_critical: {
    id: 'disk_other_critical',
    category: 'resources',
    severity: 'critical',
    defaultEnabled: true,
    label: 'Partição secundária quase cheia',
    description:
      'Mesma lógica do disk_critical mas pra partições além de / (ex.: /home, /var, /data). Server com / livre mas /home cheio pode quebrar uploads.',
    params: {
      thresholdPct: { type: 'percent', default: 90, min: 50, max: 99, label: 'Limite (%)', unit: '%' },
    },
  },
  disk_other_high: {
    id: 'disk_other_high',
    category: 'resources',
    severity: 'warning',
    defaultEnabled: true,
    label: 'Partição secundária em uso elevado',
    description: 'Aviso antecipado pras partições além de /.',
    params: {
      thresholdPct: { type: 'percent', default: 75, min: 30, max: 95, label: 'Limite (%)', unit: '%' },
    },
  },
  ram_high: {
    id: 'ram_high',
    category: 'resources',
    severity: 'warning',
    defaultEnabled: true,
    label: 'RAM em uso elevado',
    description:
      'Dispara quando RAM usada / total passa do limite. Considere investigar processos pesados ou aumentar swap.',
    params: {
      thresholdPct: { type: 'percent', default: 90, min: 50, max: 99, label: 'Limite (%)', unit: '%' },
    },
  },
  load_high: {
    id: 'load_high',
    category: 'resources',
    severity: 'warning',
    defaultEnabled: true,
    label: 'Carga (load average) alta',
    description:
      'Compara loadAvg1 com número de cores. Default 2× (load 8 num servidor de 4 cores). Indica saturação de CPU/IO.',
    params: {
      thresholdRatio: { type: 'ratio', default: 2, min: 1, max: 10, label: 'Multiplicador de cores', unit: '×' },
    },
  },
  agent_offline: {
    id: 'agent_offline',
    category: 'availability',
    severity: 'critical',
    defaultEnabled: true,
    label: 'Agent offline',
    description:
      'Dispara quando o agent não envia heartbeat há mais que o limite (default 5 min). Sinaliza problema de rede ou processo do agent parado.',
    params: {
      thresholdMin: { type: 'minutes', default: 5, min: 2, max: 1440, label: 'Tempo offline', unit: 'min' },
    },
  },
  security_fail: {
    id: 'security_fail',
    category: 'security',
    severity: 'critical',
    defaultEnabled: true,
    label: 'Falhas de segurança críticas',
    description:
      'Dispara quando o checklist de hardening tem ≥1 item de severidade "high" em status "fail" (ex.: PermitRootLogin yes, PasswordAuthentication yes).',
    params: {},
  },
  security_warn: {
    id: 'security_warn',
    category: 'security',
    severity: 'warning',
    defaultEnabled: true,
    label: 'Avisos de segurança',
    description:
      'Dispara quando o checklist de hardening tem itens em "warn" ou fails de severidade média/baixa. Menos urgente que security_fail mas pede atenção.',
    params: {},
  },
  updates_security: {
    id: 'updates_security',
    category: 'updates',
    severity: 'warning',
    defaultEnabled: true,
    label: 'Atualizações de segurança pendentes',
    description:
      'Dispara quando há ≥1 pacote com flag de segurança aguardando aplicação (apt/dnf). CVEs específicas viram findings na aba "Vulnerabilidades" — esta regra cobre o gross count.',
    params: {},
  },
  updates_stale: {
    id: 'updates_stale',
    category: 'updates',
    severity: 'info',
    defaultEnabled: true,
    label: 'Servidor sem atualizações há muito tempo',
    description:
      'Dispara quando há pacotes pendentes E o último refresh do metadata é mais antigo que o limite (default 30 dias). Sinaliza servidor "esquecido".',
    params: {
      thresholdDays: { type: 'days', default: 30, min: 7, max: 365, label: 'Dias sem refresh', unit: 'dias' },
    },
  },
  reboot_required: {
    id: 'reboot_required',
    category: 'updates',
    severity: 'warning',
    defaultEnabled: true,
    label: 'Servidor precisa de reboot',
    description:
      'Kernel ou lib core foi atualizada e está aguardando reinício pra valer. Ubuntu detecta via /var/run/reboot-required; RHEL via needs-restarting -r.',
    params: {},
  },
  cpanel_outdated: {
    id: 'cpanel_outdated',
    category: 'cpanel',
    severity: 'info',
    defaultEnabled: true,
    label: 'Nova versão patch do cPanel disponível',
    description:
      'Dispara quando o cPanel instalado tem uma versão patch mais nova publicada dentro do mesmo major. Aplicar via WHM > Upgrade ou /scripts/upcp.',
    params: {},
  },
};

/** Traduz `key` em `locale`; sem tradução, devolve o texto do registry (pt-BR). */
function trOr(locale: string, key: string, fallback: string): string {
  const out = tr(locale, key);
  return out === key ? fallback : out;
}

/**
 * Cópia da regra com label/descrição/params no idioma pedido (default: o do
 * request atual). Os textos ficam em `backend-core.json` → `alert_rules.*`;
 * o que está no registry acima é a origem pt-BR e o fallback.
 */
export function localizeRuleDef(def: RuleDef, locale: string = currentLocale()): RuleDef {
  const params: Record<string, ParamDef> = {};
  for (const [key, p] of Object.entries(def.params)) {
    params[key] = {
      ...p,
      label: trOr(locale, `backend-core:alert_rules.params.${key}`, p.label),
      unit: trOr(locale, `backend-core:alert_rules.units.${p.type}`, p.unit),
    };
  }
  return {
    ...def,
    label: trOr(locale, `backend-core:alert_rules.rules.${def.id}.label`, def.label),
    description: trOr(
      locale,
      `backend-core:alert_rules.rules.${def.id}.description`,
      def.description,
    ),
    params,
  };
}

/** Lista ordenada pra UI (mantém grouping por categoria). */
export const RULE_CATEGORIES: Array<{ key: RuleDef['category']; order: number }> = [
  { key: 'resources', order: 1 },
  { key: 'availability', order: 2 },
  { key: 'security', order: 3 },
  { key: 'updates', order: 4 },
  { key: 'cpanel', order: 5 },
];

/** Lista de IDs em ordem de exibição. */
export const RULE_ORDER: AlertRuleId[] = [
  // Resources
  'disk_critical',
  'disk_high',
  'disk_other_critical',
  'disk_other_high',
  'ram_high',
  'load_high',
  // Availability
  'agent_offline',
  // Security
  'security_fail',
  'security_warn',
  // Updates
  'updates_security',
  'updates_stale',
  'reboot_required',
  // cPanel
  'cpanel_outdated',
];

/**
 * Mescla `paramsJson` do banco com os defaults do registry. Sempre
 * devolve um objeto com TODOS os params da regra (callers nunca precisam
 * tratar `undefined`). Valores fora dos bounds são clampados.
 */
export function resolveRuleParams(
  ruleId: AlertRuleId,
  override: Record<string, unknown> | null | undefined,
): Record<string, number> {
  const def = ALERT_RULE_REGISTRY[ruleId];
  if (!def) return {};
  const result: Record<string, number> = {};
  for (const [key, p] of Object.entries(def.params)) {
    let v = p.default;
    if (override && typeof override[key] === 'number') {
      v = override[key] as number;
    }
    if (v < p.min) v = p.min;
    if (v > p.max) v = p.max;
    result[key] = v;
  }
  return result;
}
