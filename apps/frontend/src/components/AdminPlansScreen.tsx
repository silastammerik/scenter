/**
 * Administração → Planos.
 *
 * CRUD do catálogo de planos. Mostra cards lado a lado com price,
 * limites e features ativas; clique em "Editar" abre um modal lateral
 * com o form completo (features agrupadas por category, wildcard
 * separado).
 *
 * Regras hardcoded no backend e ECOADAS aqui pra UX:
 *   • Planos core (free/pro/founder) não podem ser deletados/inativados;
 *     code também é read-only.
 *   • Features `fromAddon` ficam disabled — vivem em addons.
 *   • Wildcard `*` é mutuamente exclusivo com codes específicos.
 *
 * Integração com gateway de pagamento entra numa fase futura — esta
 * tela só edita catálogo (preço de referência, features liberadas).
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  AdminPlanDTO,
  AdminPlanCreateInput,
  AdminPlanUpdateInput,
  FeatureCatalogEntry,
} from '@repo/types';
import { api } from '@/lib/api';
import { activeIntlTag } from '@/lib/intl';
import { I } from '@/components/icons';

export function AdminPlansScreen() {
  const { t, i18n } = useTranslation('admin', { keyPrefix: 'plans' });
  const [plans, setPlans] = useState<AdminPlanDTO[] | null>(null);
  const [features, setFeatures] = useState<FeatureCatalogEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<AdminPlanDTO | null>(null);
  const [creatingNew, setCreatingNew] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.adminListPlans();
      setPlans(res.plans);
      setFeatures(res.features);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Currency formatter — segue locale ativo (pt-BR=R$, en=USD, es=USD).
  // Quando integrar gateway, esse formato vai ler a moeda de cada plano.
  const currencyFmt = useMemo(() => {
    const lang = i18n.language || 'pt-BR';
    const currency = lang === 'pt-BR' ? 'BRL' : 'USD';
    return new Intl.NumberFormat(activeIntlTag(), { style: 'currency', currency });
  }, [i18n.language]);

  const handleDelete = useCallback(
    async (p: AdminPlanDTO) => {
      if (p.subscriberCount > 0) {
        alert(t('delete_blocked'));
        return;
      }
      if (!confirm(t('delete_confirm', { name: p.name }))) return;
      try {
        await api.adminDeletePlan(p.id);
        await reload();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [reload, t],
  );

  const closeForm = useCallback(() => {
    setEditing(null);
    setCreatingNew(false);
  }, []);

  return (
    <div className="p-5 max-w-7xl mx-auto w-full">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-medium tracking-tight">{t('title')}</h1>
          <p className="text-[13px] text-zinc-500 mt-1">{t('subtitle')}</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void reload()}
            disabled={loading}
            className="h-9 px-3 rounded-md border hairline text-[12.5px] text-zinc-200 hover:bg-white/[.04] disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <I.Refresh size={13} className={loading ? 'animate-spin' : ''} />
            {t('reload')}
          </button>
          <button
            type="button"
            onClick={() => setCreatingNew(true)}
            className="h-9 px-3 rounded-md bg-[color:var(--accent)] text-white text-[12.5px] hover:opacity-90 inline-flex items-center gap-1.5"
          >
            <I.Plus size={13} />
            {t('new_plan')}
          </button>
        </div>
      </div>

      {error && (
        <div className="mb-3 rounded-md border border-rose-500/40 bg-rose-500/10 text-rose-200 px-3 py-2 text-[12.5px]">
          {error}
        </div>
      )}

      {loading && !plans && (
        <div className="text-[12.5px] text-zinc-500 font-mono">{t('loading')}</div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {plans?.map((p) => (
          <PlanCard
            key={p.id}
            plan={p}
            features={features}
            onEdit={() => setEditing(p)}
            onDelete={() => void handleDelete(p)}
            currencyFmt={currencyFmt}
          />
        ))}
      </div>

      {(editing || creatingNew) && (
        <PlanFormModal
          plan={editing}
          features={features}
          onClose={closeForm}
          onSaved={async () => {
            await reload();
            closeForm();
          }}
        />
      )}
    </div>
  );
}

function PlanCard({
  plan,
  features,
  onEdit,
  onDelete,
  currencyFmt,
}: {
  plan: AdminPlanDTO;
  features: FeatureCatalogEntry[];
  onEdit: () => void;
  onDelete: () => void;
  currencyFmt: Intl.NumberFormat;
}) {
  const { t } = useTranslation('admin', { keyPrefix: 'plans' });
  const hasWildcard = plan.features.includes('*');
  const featureLabels = hasWildcard
    ? [t('feature_wildcard_label')]
    : plan.features
        .map((c) => features.find((f) => f.code === c)?.code ?? c)
        .sort();

  const subscribersLabel =
    plan.subscriberCount === 0
      ? t('subscribers_zero')
      : t('subscribers', { count: plan.subscriberCount });

  return (
    <div
      className={`rounded-lg border hairline p-4 bg-white/[.02] flex flex-col gap-3 ${plan.active ? '' : 'opacity-60'}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-[16px] font-medium text-zinc-100">{plan.name}</h2>
            {plan.isCore && (
              <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-200 ring-1 ring-violet-500/30 font-mono">
                {t('core_badge')}
              </span>
            )}
            {!plan.active && (
              <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-200 ring-1 ring-rose-500/30 font-mono">
                {t('inactive_badge')}
              </span>
            )}
            {!plan.publiclyListed && (
              <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-zinc-500/15 text-zinc-300 ring-1 ring-zinc-500/30 font-mono">
                {t('hidden_badge')}
              </span>
            )}
          </div>
          <div className="text-[11px] font-mono text-zinc-500 mt-0.5">{plan.code}</div>
        </div>
      </div>

      <div className="flex items-baseline gap-1">
        <span className="text-[22px] font-medium text-zinc-100">
          {plan.monthlyPriceCents === 0
            ? t('price_free')
            : t('price_per_month', {
                price: currencyFmt.format(plan.monthlyPriceCents / 100),
              })}
        </span>
      </div>

      <div className="text-[12px] text-zinc-400">
        {plan.maxServers == null
          ? t('max_unlimited')
          : t('max_servers_value', { count: plan.maxServers })}
      </div>

      <div className="text-[11.5px] text-zinc-500">{subscribersLabel}</div>

      <ul className="text-[11.5px] text-zinc-300 space-y-0.5 font-mono">
        {featureLabels.slice(0, 8).map((f) => (
          <li key={f} className="truncate">
            · {f}
          </li>
        ))}
        {featureLabels.length > 8 && (
          <li className="text-zinc-500">… +{featureLabels.length - 8}</li>
        )}
      </ul>

      <div className="flex items-center gap-2 pt-1 mt-auto">
        <button
          type="button"
          onClick={onEdit}
          className="flex-1 h-8 rounded-md border hairline text-[12px] text-zinc-200 hover:bg-white/[.04]"
        >
          {t('edit')}
        </button>
        <button
          type="button"
          onClick={onDelete}
          disabled={plan.isCore || plan.subscriberCount > 0}
          title={plan.subscriberCount > 0 ? t('delete_blocked') : undefined}
          className="h-8 px-3 rounded-md border border-rose-500/30 text-[12px] text-rose-200 hover:bg-rose-500/10 disabled:opacity-30 disabled:cursor-not-allowed"
        >
          {t('delete')}
        </button>
      </div>
    </div>
  );
}

function PlanFormModal({
  plan,
  features,
  onClose,
  onSaved,
}: {
  plan: AdminPlanDTO | null;
  features: FeatureCatalogEntry[];
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const { t } = useTranslation('admin', { keyPrefix: 'plans.form' });
  const { t: tOps } = useTranslation('admin-ops', { keyPrefix: 'plans' });
  const isNew = !plan;
  const isCore = plan?.isCore ?? false;

  const [code, setCode] = useState(plan?.code ?? '');
  const [name, setName] = useState(plan?.name ?? '');
  const [maxServers, setMaxServers] = useState<string>(
    plan?.maxServers == null ? '' : String(plan.maxServers),
  );
  const [priceCents, setPriceCents] = useState<string>(
    plan?.monthlyPriceCents == null ? '0' : (plan.monthlyPriceCents / 100).toFixed(2),
  );
  const [usdPrice, setUsdPrice] = useState<string>(
    plan?.usdPriceCents == null ? '' : (plan.usdPriceCents / 100).toFixed(2),
  );
  const [publiclyListed, setPubliclyListed] = useState(plan?.publiclyListed ?? true);
  const [active, setActive] = useState(plan?.active ?? true);
  const initialFeatures = plan?.features ?? [];
  const [wildcard, setWildcard] = useState(initialFeatures.includes('*'));
  const [picked, setPicked] = useState<Set<string>>(
    new Set(initialFeatures.filter((f) => f !== '*')),
  );

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Features agrupadas por category, ordenado pra UX consistente.
  const grouped = useMemo(() => {
    const map = new Map<string, FeatureCatalogEntry[]>();
    for (const f of features) {
      const arr = map.get(f.category) ?? [];
      arr.push(f);
      map.set(f.category, arr);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [features]);

  const toggleFeature = useCallback((code: string) => {
    setPicked((cur) => {
      const next = new Set(cur);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  }, []);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setError(null);
      const featureList = wildcard ? ['*'] : [...picked];
      const priceFloat = Number.parseFloat(priceCents.replace(',', '.'));
      const priceInt = Number.isFinite(priceFloat) ? Math.round(priceFloat * 100) : 0;
      // USD vazio = 0 (remove o preço USD); senão converte pra centavos.
      const usdFloat = Number.parseFloat(usdPrice.replace(',', '.'));
      const usdInt = usdPrice.trim() === '' ? 0 : Number.isFinite(usdFloat) ? Math.round(usdFloat * 100) : 0;
      const maxInt = maxServers.trim() === '' ? null : Number.parseInt(maxServers, 10);

      setSaving(true);
      try {
        if (isNew) {
          const payload: AdminPlanCreateInput = {
            code: code.trim(),
            name: name.trim(),
            maxServers: maxInt,
            features: featureList,
            monthlyPriceCents: priceInt,
            usdPriceCents: usdInt,
            publiclyListed,
            active,
          };
          await api.adminCreatePlan(payload);
        } else {
          const patch: AdminPlanUpdateInput = {
            name: name.trim(),
            maxServers: maxInt,
            features: featureList,
            monthlyPriceCents: priceInt,
            usdPriceCents: usdInt,
            publiclyListed,
            active,
          };
          await api.adminUpdatePlan(plan!.id, patch);
        }
        await onSaved();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setSaving(false);
      }
    },
    [
      wildcard,
      picked,
      priceCents,
      maxServers,
      isNew,
      code,
      name,
      publiclyListed,
      active,
      plan,
      onSaved,
    ],
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="surface-2 rounded-lg border hairline w-full max-w-2xl max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <form onSubmit={handleSubmit}>
          <div className="px-5 h-12 flex items-center justify-between border-b hairline">
            <h2 className="text-[15px] font-medium">{isNew ? t('title_new') : t('title_edit')}</h2>
            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 grid place-items-center rounded text-zinc-400 hover:text-zinc-200 hover:bg-white/[.05]"
            >
              <I.X size={14} />
            </button>
          </div>

          <div className="p-5 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="text-[11.5px] text-zinc-500 font-mono uppercase tracking-wider">
                  {t('code')}
                </label>
                <input
                  type="text"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  disabled={!isNew || isCore}
                  spellCheck={false}
                  className="mt-1 w-full h-9 rounded-md border hairline bg-[#070709] text-zinc-100 px-2.5 text-[12.5px] font-mono outline-none focus:ring-1 focus:ring-amber-500/40 disabled:opacity-60"
                />
                <p className="text-[10.5px] text-zinc-500 mt-1">
                  {isCore ? t('code_locked') : t('code_help')}
                </p>
              </div>
              <div>
                <label className="text-[11.5px] text-zinc-500 font-mono uppercase tracking-wider">
                  {t('name')}
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  maxLength={120}
                  className="mt-1 w-full h-9 rounded-md border hairline bg-[#070709] text-zinc-100 px-2.5 text-[12.5px] outline-none focus:ring-1 focus:ring-amber-500/40"
                />
              </div>
              <div>
                <label className="text-[11.5px] text-zinc-500 font-mono uppercase tracking-wider">
                  {t('max_servers')}
                </label>
                <input
                  type="number"
                  min={0}
                  value={maxServers}
                  onChange={(e) => setMaxServers(e.target.value)}
                  placeholder="∞"
                  className="mt-1 w-full h-9 rounded-md border hairline bg-[#070709] text-zinc-100 px-2.5 text-[12.5px] tabnum outline-none focus:ring-1 focus:ring-amber-500/40"
                />
                <p className="text-[10.5px] text-zinc-500 mt-1">{t('max_servers_help')}</p>
              </div>
              <div>
                <label className="text-[11.5px] text-zinc-500 font-mono uppercase tracking-wider">
                  {t('price')} (BRL)
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={priceCents}
                  onChange={(e) => setPriceCents(e.target.value)}
                  className="mt-1 w-full h-9 rounded-md border hairline bg-[#070709] text-zinc-100 px-2.5 text-[12.5px] tabnum outline-none focus:ring-1 focus:ring-amber-500/40"
                />
                <p className="text-[10.5px] text-zinc-500 mt-1">{t('price_help')}</p>
              </div>
              <div>
                <label className="text-[11.5px] text-zinc-500 font-mono uppercase tracking-wider">
                  {tOps('price_usd')}
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={usdPrice}
                  onChange={(e) => setUsdPrice(e.target.value)}
                  placeholder="—"
                  className="mt-1 w-full h-9 rounded-md border hairline bg-[#070709] text-zinc-100 px-2.5 text-[12.5px] tabnum outline-none focus:ring-1 focus:ring-amber-500/40"
                />
                <p className="text-[10.5px] text-zinc-500 mt-1">
                  {tOps('price_usd_help')}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-4">
              <label className="inline-flex items-center gap-2 text-[12.5px] text-zinc-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={publiclyListed}
                  onChange={(e) => setPubliclyListed(e.target.checked)}
                  className="accent-[color:var(--accent)]"
                />
                {t('publicly_listed')}
              </label>
              <label className="inline-flex items-center gap-2 text-[12.5px] text-zinc-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                  disabled={isCore}
                  className="accent-[color:var(--accent)] disabled:opacity-50"
                />
                {t('active')}
                {isCore && (
                  <span className="text-[10.5px] text-zinc-500">({t('active_core_help')})</span>
                )}
              </label>
            </div>

            <div>
              <div className="text-[11.5px] text-zinc-500 font-mono uppercase tracking-wider mb-2">
                {t('features')}
              </div>
              <label className="flex items-start gap-2 text-[12.5px] text-zinc-200 cursor-pointer rounded-md p-2.5 border hairline bg-amber-500/[.04]">
                <input
                  type="checkbox"
                  checked={wildcard}
                  onChange={(e) => setWildcard(e.target.checked)}
                  className="accent-[color:var(--accent)] mt-0.5"
                />
                <div>
                  <div>{t('features_wildcard')}</div>
                  <div className="text-[10.5px] text-zinc-500 mt-0.5">
                    {t('features_wildcard_help')}
                  </div>
                </div>
              </label>
              <div className={`mt-3 space-y-3 ${wildcard ? 'opacity-40 pointer-events-none' : ''}`}>
                {grouped.map(([cat, items]) => (
                  <div key={cat}>
                    <div className="text-[10.5px] uppercase tracking-wider text-zinc-500 font-mono mb-1">
                      {cat}
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-1">
                      {items.map((f) => (
                        <label
                          key={f.code}
                          className={`flex items-start gap-2 text-[12px] rounded p-1.5 hover:bg-white/[.03] ${
                            f.fromAddon ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer text-zinc-200'
                          }`}
                          title={f.fromAddon ? t('features_addon_help') : f.description}
                        >
                          <input
                            type="checkbox"
                            checked={picked.has(f.code)}
                            disabled={f.fromAddon}
                            onChange={() => toggleFeature(f.code)}
                            className="accent-[color:var(--accent)] mt-0.5"
                          />
                          <div className="min-w-0">
                            <div className="font-mono truncate">{f.code}</div>
                            <div className="text-[10.5px] text-zinc-500 truncate">
                              {f.description}
                            </div>
                          </div>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {error && (
              <div className="rounded-md border border-rose-500/40 bg-rose-500/10 text-rose-200 px-3 py-2 text-[12.5px]">
                {error}
              </div>
            )}
          </div>

          <div className="px-5 py-3 border-t hairline flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-md border hairline text-[12.5px] text-zinc-200 hover:bg-white/[.04]"
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-9 px-4 rounded-md bg-[color:var(--accent)] text-white text-[12.5px] hover:opacity-90 disabled:opacity-50"
            >
              {saving ? t('saving') : t('save')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
