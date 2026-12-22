/**
 * Aba "Alertas" do server-detail — config de regras de monitoramento
 * POR ESTE SERVIDOR.
 *
 * Hierarquia visual:
 *   - Origin badge na regra: "Server" / "Workspace" / "Default" pra deixar
 *     claro de onde vem o valor vigente
 *   - Quando "Workspace" ou "Default", expandir + salvar cria um override
 *     server-level (POST). O badge muda pra "Server".
 *   - Botão "Voltar pro workspace" DELETA o override server-level — volta
 *     a herdar.
 *
 * Mostra TODAS as regras do registry, não só monitoring. O user pode
 * querer customizar (ex.) o limite de updates_stale só pra um server
 * específico que sabe que fica desligado por longos períodos.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ServerAlertRuleStateDTO, AlertRuleParamDef } from '@repo/types';
import { Btn, Card } from '@/components/ui';
import { I } from '@/components/icons';
import { api } from '@/lib/api';
import { useToast } from '@/components/Toast';

/** Keys do namespace `ops` — traduzidas no render. */
const CATEGORY_LABELS: Record<ServerAlertRuleStateDTO['def']['category'], string> = {
  resources: 'alert_categories.resources',
  availability: 'alert_categories.availability',
  security: 'alert_categories.security',
  updates: 'alert_categories.updates',
  cpanel: 'alert_categories.cpanel',
};

const CATEGORY_ORDER: ServerAlertRuleStateDTO['def']['category'][] = [
  'resources',
  'availability',
  'security',
  'updates',
  'cpanel',
];

const SEVERITY_STYLE: Record<ServerAlertRuleStateDTO['def']['severity'], string> = {
  critical: 'text-rose-300 border-rose-500/40 bg-rose-500/[.06]',
  warning: 'text-amber-300 border-amber-500/40 bg-amber-500/[.06]',
  info: 'text-cyan-300 border-cyan-500/40 bg-cyan-500/[.06]',
};

const ORIGIN_STYLE: Record<ServerAlertRuleStateDTO['origin'], string> = {
  server: 'text-amber-300 bg-amber-500/10 border-amber-500/30',
  workspace: 'text-cyan-300 bg-cyan-500/10 border-cyan-500/30',
  default: 'text-zinc-500 bg-white/[.02] border-zinc-500/20',
};

export function ServerAlertsTab({ serverPublicId }: { serverPublicId: string }) {
  const { t } = useTranslation('server');
  const { t: tOps } = useTranslation('ops');
  const [rules, setRules] = useState<ServerAlertRuleStateDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** ruleId → timestamp do último save bem-sucedido. Usado pra mostrar
   *  toast inline "Salvo ✓" por 2.5s. Mais discreto que window.alert,
   *  mais visível que só o badge mudar. */
  const [savedAt, setSavedAt] = useState<Record<string, number>>({});
  const toast = useToast();

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await api.listServerAlertRules(serverPublicId);
      setRules(r.rules);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [serverPublicId]);

  useEffect(() => {
    void load();
  }, [load]);

  const grouped = useMemo(() => {
    const m = new Map<ServerAlertRuleStateDTO['def']['category'], ServerAlertRuleStateDTO[]>();
    for (const r of rules) {
      const arr = m.get(r.def.category) ?? [];
      arr.push(r);
      m.set(r.def.category, arr);
    }
    return CATEGORY_ORDER.map((key) => ({ key, rules: m.get(key) ?? [] })).filter(
      (g) => g.rules.length > 0,
    );
  }, [rules]);

  const handleUpdate = async (
    ruleId: string,
    patch: { enabled?: boolean; params?: Record<string, number> },
  ) => {
    try {
      await api.updateServerAlertRule(serverPublicId, ruleId, patch);
      await load();
      // Dois feedbacks visuais: toast global (top-right, visível mesmo
      // se o user tiver scrollado) + badge inline na linha (some em 2.5s).
      const ruleLabel = rules.find((r) => r.def.id === ruleId)?.def.label ?? ruleId;
      toast.success(t('alerts_tab.saved_toast_full', { rule: ruleLabel }));
      setSavedAt((s) => ({ ...s, [ruleId]: Date.now() }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(t('alerts_tab.save_failed', { error: msg }));
    }
  };

  const handleReset = async (ruleId: string) => {
    if (!window.confirm(t('alerts_tab.reset_confirm'))) return;
    try {
      await api.resetServerAlertRule(serverPublicId, ruleId);
      await load();
      const ruleLabel = rules.find((r) => r.def.id === ruleId)?.def.label ?? ruleId;
      toast.success(t('alerts_tab.reset_toast_full', { rule: ruleLabel }));
      setSavedAt((s) => ({ ...s, [ruleId]: Date.now() }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(t('alerts_tab.save_failed', { error: msg }));
    }
  };

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">{t('alerts_tab.loading')}</div>;
  }

  return (
    <div className="p-5 max-w-3xl mx-auto w-full space-y-5">
      <div>
        <h2 className="text-[18px] font-medium tracking-tight">{t('alerts_tab.title')}</h2>
        <p className="text-[12.5px] text-zinc-500 mt-0.5 leading-snug">{t('alerts_tab.subtitle')}</p>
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
                savedAt={savedAt[r.def.id] ?? null}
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
  savedAt,
  onUpdate,
  onReset,
}: {
  rule: ServerAlertRuleStateDTO;
  /** Epoch ms do último save bem-sucedido pra essa regra (ou null). */
  savedAt: number | null;
  onUpdate: (patch: { enabled?: boolean; params?: Record<string, number> }) => void;
  onReset: () => void;
}) {
  const { t } = useTranslation('server');
  const hasParams = Object.keys(rule.def.params).length > 0;
  const [expanded, setExpanded] = useState(false);
  // Toast de "Salvo ✓" — visível por 2.5s após cada save. Usa savedAt
  // como trigger: quando muda, agenda um timer pra esconder.
  const [showSaved, setShowSaved] = useState(false);
  useEffect(() => {
    if (savedAt == null) return;
    setShowSaved(true);
    const id = setTimeout(() => setShowSaved(false), 2500);
    return () => clearTimeout(id);
  }, [savedAt]);
  const [draft, setDraft] = useState<Record<string, number>>(() => {
    const out: Record<string, number> = {};
    for (const [k, p] of Object.entries(rule.def.params)) {
      out[k] = rule.effectiveParams?.[k] ?? p.default;
    }
    return out;
  });

  useEffect(() => {
    const out: Record<string, number> = {};
    for (const [k, p] of Object.entries(rule.def.params)) {
      out[k] = rule.effectiveParams?.[k] ?? p.default;
    }
    setDraft(out);
  }, [rule]);

  const hasParamChanges = useMemo(() => {
    for (const k of Object.keys(rule.def.params)) {
      const current = rule.effectiveParams?.[k] ?? rule.def.params[k]!.default;
      if (draft[k] !== current) return true;
    }
    return false;
  }, [draft, rule]);

  return (
    <div className="p-3">
      <div className="flex items-start gap-3">
        <button
          type="button"
          onClick={() => onUpdate({ enabled: !rule.effectiveEnabled })}
          className={`shrink-0 mt-0.5 relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
            rule.effectiveEnabled ? 'bg-emerald-500/70' : 'bg-zinc-700/50'
          }`}
          aria-label={rule.effectiveEnabled ? t('alerts_tab.disable') : t('alerts_tab.enable')}
        >
          <span
            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
              rule.effectiveEnabled ? 'translate-x-5' : 'translate-x-1'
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
            <span
              className={`text-[10px] font-mono px-1.5 py-0.5 rounded border uppercase tracking-wider ${ORIGIN_STYLE[rule.origin]}`}
              title={t(`alerts_tab.origin_${rule.origin}_tooltip`)}
            >
              {t(`alerts_tab.origin_${rule.origin}`)}
            </span>
            {showSaved && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-200 ring-1 ring-emerald-500/40 uppercase tracking-wider animate-pulse">
                {t('alerts_tab.saved_toast')}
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
                {expanded ? t('alerts_tab.hide_params') : t('alerts_tab.show_params')}
                <span className="text-zinc-600">
                  (
                  {Object.entries(rule.def.params)
                    .map(([k, p]) => `${draft[k] ?? p.default}${p.unit}`)
                    .join(' · ')}
                  )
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
                  <div className="flex items-center gap-2 pt-1 flex-wrap">
                    <Btn
                      size="sm"
                      variant="primary"
                      disabled={!hasParamChanges}
                      onClick={() => onUpdate({ params: draft })}
                    >
                      {t('alerts_tab.save_server_override')}
                    </Btn>
                    {rule.origin === 'server' && (
                      <Btn size="sm" variant="ghost" onClick={onReset}>
                        {t('alerts_tab.reset_to_workspace')}
                      </Btn>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
          {rule.origin === 'server' && !hasParams && (
            <button
              type="button"
              onClick={onReset}
              className="text-[11px] text-zinc-400 hover:text-zinc-100 mt-2 inline-flex items-center gap-1"
            >
              <I.X size={10} /> {t('alerts_tab.reset_to_workspace')}
            </button>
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
