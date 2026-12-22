/**
 * Tela `/settings` → seção "Regras de alerta" — lista todas as regras
 * configuráveis (do registry no backend), agrupadas por categoria, e
 * permite:
 *   - liga/desliga cada regra
 *   - editar thresholds (params) dentro dos bounds declarados no registry
 *   - resetar pra default
 *
 * Comportamento das regras default-ativas: sem override no banco, a
 * regra usa `defaultEnabled` + defaults do registry. Quando o user
 * customiza, criamos uma row em AlertRuleConfig.
 *
 * Os params são tipados por kind ('percent', 'minutes', 'days', 'ratio',
 * 'count') — UI renderiza input adequado pra cada tipo.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AlertRuleStateDTO, AlertRuleParamDef } from '@repo/types';
import { Btn, Card } from '@/components/ui';
import { I } from '@/components/icons';
import { api } from '@/lib/api';
import { useToast } from '@/components/Toast';

interface CategoryGroup {
  key: AlertRuleStateDTO['def']['category'];
  label: string;
}

/** Keys do namespace `ops` — traduzidas no render. */
const CATEGORY_LABELS: Record<CategoryGroup['key'], string> = {
  resources: 'alert_categories.resources_long',
  availability: 'alert_categories.availability',
  security: 'alert_categories.security',
  updates: 'alert_categories.updates',
  cpanel: 'alert_categories.cpanel',
};

const CATEGORY_ORDER: CategoryGroup['key'][] = [
  'resources',
  'availability',
  'security',
  'updates',
  'cpanel',
];

const SEVERITY_STYLE: Record<AlertRuleStateDTO['def']['severity'], string> = {
  critical: 'text-rose-300 border-rose-500/40 bg-rose-500/[.06]',
  warning: 'text-amber-300 border-amber-500/40 bg-amber-500/[.06]',
  info: 'text-cyan-300 border-cyan-500/40 bg-cyan-500/[.06]',
};

export function AlertRulesScreen() {
  const { t } = useTranslation('settings');
  const { t: tOps } = useTranslation('ops');
  const [rules, setRules] = useState<AlertRuleStateDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await api.listAlertRules();
      setRules(r.rules);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const grouped = useMemo(() => {
    const m = new Map<CategoryGroup['key'], AlertRuleStateDTO[]>();
    for (const r of rules) {
      const arr = m.get(r.def.category) ?? [];
      arr.push(r);
      m.set(r.def.category, arr);
    }
    return CATEGORY_ORDER.map((key) => ({ key, rules: m.get(key) ?? [] })).filter(
      (g) => g.rules.length > 0,
    );
  }, [rules]);

  const toast = useToast();

  const handleUpdate = async (
    ruleId: string,
    patch: { enabled?: boolean; params?: Record<string, number> },
  ) => {
    try {
      const updated = await api.updateAlertRule(ruleId, patch);
      setRules((prev) => prev.map((r) => (r.def.id === ruleId ? updated : r)));
      toast.success(t('alertRules.saved_toast', { rule: updated.def.label }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(t('alertRules.save_failed', { error: msg }));
    }
  };

  const handleReset = async (ruleId: string) => {
    if (!window.confirm(t('alertRules.reset_confirm'))) return;
    try {
      await api.resetAlertRule(ruleId);
      await load();
      const label = rules.find((r) => r.def.id === ruleId)?.def.label ?? ruleId;
      toast.success(t('alertRules.reset_toast', { rule: label }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(t('alertRules.save_failed', { error: msg }));
    }
  };

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">{t('alertRules.loading')}</div>;
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-[18px] font-medium tracking-tight">{t('alertRules.title')}</h2>
        <p className="text-[12.5px] text-zinc-500 mt-0.5">{t('alertRules.subtitle')}</p>
      </div>

      {error && (
        <Card className="p-3 border border-rose-500/30 bg-rose-500/10 text-[12px] text-rose-200">
          {error}
        </Card>
      )}

      {grouped.map((g) => (
        <div key={g.key} className="space-y-2">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 font-mono">
            {tOps(CATEGORY_LABELS[g.key])}
          </div>
          <Card className="overflow-hidden divide-y divide-white/[.05]">
            {g.rules.map((r) => (
              <RuleRow
                key={r.def.id}
                rule={r}
                onUpdate={(patch) => void handleUpdate(r.def.id, patch)}
                onReset={() => void handleReset(r.def.id)}
              />
            ))}
          </Card>
        </div>
      ))}
    </div>
  );
}

function RuleRow({
  rule,
  onUpdate,
  onReset,
}: {
  rule: AlertRuleStateDTO;
  onUpdate: (patch: { enabled?: boolean; params?: Record<string, number> }) => void;
  onReset: () => void;
}) {
  const { t } = useTranslation('settings');
  const enabled = rule.enabled ?? rule.def.defaultEnabled;
  const hasParams = Object.keys(rule.def.params).length > 0;
  const [expanded, setExpanded] = useState(false);
  // Edit state pros params (controlled inputs).
  const [draft, setDraft] = useState<Record<string, number>>(() => {
    const out: Record<string, number> = {};
    for (const [k, p] of Object.entries(rule.def.params)) {
      out[k] = rule.params?.[k] ?? p.default;
    }
    return out;
  });
  const [saving, setSaving] = useState(false);

  // Resync quando rule mudar (após save).
  useEffect(() => {
    const out: Record<string, number> = {};
    for (const [k, p] of Object.entries(rule.def.params)) {
      out[k] = rule.params?.[k] ?? p.default;
    }
    setDraft(out);
  }, [rule]);

  const isCustomized = rule.enabled !== null || rule.params !== null;
  const hasChanges = useMemo(() => {
    for (const [k] of Object.entries(rule.def.params)) {
      const current = rule.params?.[k] ?? rule.def.params[k]!.default;
      if (draft[k] !== current) return true;
    }
    return false;
  }, [draft, rule]);

  const handleSave = async () => {
    setSaving(true);
    try {
      onUpdate({ params: draft });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-3">
      <div className="flex items-start gap-3">
        <button
          type="button"
          onClick={() => onUpdate({ enabled: !enabled })}
          className={`shrink-0 mt-0.5 relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
            enabled ? 'bg-emerald-500/70' : 'bg-zinc-700/50'
          }`}
          aria-label={enabled ? t('alertRules.disable') : t('alertRules.enable')}
        >
          <span
            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
              enabled ? 'translate-x-5' : 'translate-x-1'
            }`}
          />
        </button>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[13px] font-medium text-zinc-100">{rule.def.label}</span>
            <span
              className={`text-[10px] font-mono px-1.5 py-0.5 rounded border uppercase tracking-wider ${SEVERITY_STYLE[rule.def.severity]}`}
            >
              {rule.def.severity}
            </span>
            {isCustomized && (
              <span className="text-[10px] font-mono text-amber-400 uppercase tracking-wider">
                {t('alertRules.customized')}
              </span>
            )}
          </div>
          <p className="text-[12px] text-zinc-500 mt-1 leading-snug">{rule.def.description}</p>
          {hasParams && (
            <div className="mt-2">
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="text-[11.5px] font-mono text-zinc-400 hover:text-zinc-100 inline-flex items-center gap-1"
              >
                <I.ArrowR
                  size={10}
                  className={`transition-transform ${expanded ? 'rotate-90' : ''}`}
                />
                {expanded ? t('alertRules.hide_params') : t('alertRules.show_params')}
                <span className="text-zinc-600">
                  ({Object.values(rule.def.params)
                    .map((p) => `${draft[Object.keys(rule.def.params).find((k) => rule.def.params[k] === p)!] ?? p.default}${p.unit}`)
                    .join(' · ')})
                </span>
              </button>
              {expanded && (
                <div className="mt-2 space-y-2 pl-2 border-l-2 border-white/[.06]">
                  {Object.entries(rule.def.params).map(([key, def]) => (
                    <ParamInput
                      key={key}
                      paramKey={key}
                      def={def}
                      value={draft[key] ?? def.default}
                      onChange={(v) => setDraft((d) => ({ ...d, [key]: v }))}
                    />
                  ))}
                  <div className="flex items-center gap-2 pt-1">
                    <Btn size="sm" variant="primary" disabled={!hasChanges || saving} onClick={() => void handleSave()}>
                      {saving ? t('alertRules.saving') : t('alertRules.save')}
                    </Btn>
                    {isCustomized && (
                      <Btn size="sm" variant="ghost" onClick={onReset}>
                        {t('alertRules.reset_to_default')}
                      </Btn>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ParamInput({
  paramKey,
  def,
  value,
  onChange,
}: {
  paramKey: string;
  def: AlertRuleParamDef;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block">
      <div className="text-[11px] text-zinc-500 mb-0.5 flex items-center justify-between">
        <span>
          {def.label} <span className="text-zinc-600 font-mono">({paramKey})</span>
        </span>
        <span className="font-mono text-zinc-400">
          {value}
          {def.unit}{' '}
          <span className="text-zinc-600">
            (range: {def.min}–{def.max}, default: {def.default})
          </span>
        </span>
      </div>
      <input
        type="range"
        min={def.min}
        max={def.max}
        step={def.type === 'percent' || def.type === 'minutes' || def.type === 'days' || def.type === 'count' ? 1 : 0.5}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-amber-500"
      />
    </label>
  );
}
