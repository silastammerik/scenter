/**
 * Tela /billing — estado atual do plano + catálogo + uso.
 *
 * Checkout via AbacatePay (Fase 8): cada plano pago tem um botão
 * "Assinar com PIX/Cartão" que chama POST /api/billing/checkout/subscription
 * e abre a URL devolvida em nova aba. Quando o gateway não está
 * configurado, o backend devolve 503 e o botão mostra o erro.
 *
 * Componentes do `FeatureGate` não são usados aqui — essa página é
 * sempre acessível, mesmo no Free, pra usuário ver o que está
 * deixando na mesa.
 */

import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { AddonDTO, BillingMeResponse, PlanDTO } from '@repo/types';
import { api } from '@/lib/api';
import { fmtCurrency } from '@/lib/intl';

type Currency = 'BRL' | 'USD';

/** Preço do plano na moeda escolhida (centavos). null = sem preço naquela moeda. */
function planPriceCents(p: PlanDTO, currency: Currency): number | null {
  return currency === 'BRL' ? p.monthlyPriceCents : p.usdPriceCents;
}

export function BillingScreen() {
  const { t } = useTranslation('billing');
  const [me, setMe] = useState<BillingMeResponse | null>(null);
  const [plans, setPlans] = useState<PlanDTO[]>([]);
  const [addons, setAddons] = useState<AddonDTO[]>([]);
  const [activeCurrencies, setActiveCurrencies] = useState<Currency[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.billingMe(), api.billingPlans(), api.billingAddons(), api.billingGateways()])
      .then(([m, p, a, g]) => {
        if (cancelled) return;
        setMe(m);
        setPlans(p);
        setAddons(a);
        setActiveCurrencies(g.currencies);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return <div className="p-6 text-zinc-500 font-mono text-[12.5px]">{t('loading')}</div>;
  }
  if (error) {
    return (
      <div className="p-6">
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
          {error}
        </div>
      </div>
    );
  }
  if (!me) return null;

  // Moeda resolvida pelo backend (país via IP + override + gateway ativo).
  const currency: Currency = me.currency;
  const ent = me.entitlements;
  const currentPlan = ent.plan;
  const isTrialing = me.subscription?.status === 'trialing';
  const isLifetime = me.subscription?.lifetime ?? false;
  const trialDaysLeft = isTrialing && me.subscription?.trialEndsAt ? daysUntil(me.subscription.trialEndsAt) : null;

  return (
    <div className="p-5 space-y-5 max-w-[1100px]">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-[22px] font-medium tracking-tight">{t('screen.title')}</h1>
          <p className="text-[13px] text-zinc-500 mt-0.5">
            {t('screen.subtitle')}
          </p>
        </div>
        {activeCurrencies.length > 1 && (
          <CurrencySwitcher current={currency} options={activeCurrencies} />
        )}
      </div>

      {/* Bloco do plano atual */}
      <div className="rounded-xl border hairline surface-1 p-5">
        <div className="flex items-start justify-between flex-wrap gap-3">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500">{t('screen.current_plan')}</div>
            <div className="flex items-center gap-2 mt-1">
              <span className="text-[24px] font-medium">{currentPlan.name}</span>
              {isLifetime && (
                <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30 font-mono uppercase tracking-wider">
                  lifetime
                </span>
              )}
              {isTrialing && (
                <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30 font-mono uppercase tracking-wider">
                  trial
                </span>
              )}
              {me.subscription?.status === 'past_due' && (
                <span className="text-[10px] px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30 font-mono uppercase tracking-wider">
                  {t('screen.badge_past_due')}
                </span>
              )}
              {me.subscription?.status === 'canceled' && (
                <span className="text-[10px] px-2 py-0.5 rounded bg-zinc-500/15 text-zinc-300 ring-1 ring-zinc-500/30 font-mono uppercase tracking-wider">
                  {t('screen.badge_canceled')}
                </span>
              )}
            </div>
            <div className="text-[12px] text-zinc-500 mt-1 font-mono">
              {ent.plan.maxServers != null
                ? t('screen.max_servers', { count: ent.plan.maxServers })
                : t('screen.unlimited_servers')}
              {' · '}
              {currentPlan.monthlyPriceCents > 0
                ? t('screen.price_per_month', { price: formatBRL(currentPlan.monthlyPriceCents) })
                : t('screen.free_lower')}
            </div>
            {trialDaysLeft != null && trialDaysLeft >= 0 && (
              <div className="text-[12px] text-amber-300 mt-2 font-mono">
                {t('screen.trial_expires', { count: trialDaysLeft })}
              </div>
            )}
          </div>

          {/* Uso */}
          <div className="text-right">
            <div className="text-[11px] uppercase tracking-wider text-zinc-500">{t('screen.usage')}</div>
            <div className="text-[18px] font-mono mt-1">
              {me.usage.servers}{' '}
              <span className="text-zinc-500 text-[14px]">
                {t('screen.usage_of_servers', { max: me.usage.maxServers ?? '∞' })}
              </span>
            </div>
            {me.usage.maxServers != null && me.usage.servers >= me.usage.maxServers && (
              <div className="text-[11px] text-rose-300 mt-1 font-mono">{t('screen.limit_reached')}</div>
            )}
          </div>
        </div>
      </div>

      {/* Catálogo de planos — cards de preço + matriz de comparação */}
      <div>
        <h2 className="text-[15px] font-medium mb-3">{t('screen.available_plans')}</h2>

        {/* Cards de preço (3 colunas) */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {plans.map((p) => {
            const isCurrent = p.code === currentPlan.code;
            const isPopular = p.code === 'pro';
            return (
              <div
                key={p.code}
                className={`relative rounded-xl border p-5 flex flex-col ${
                  isPopular
                    ? 'border-accent/50 bg-accent/[.05] ring-1 ring-accent/30'
                    : isCurrent
                      ? 'border-accent/40 bg-accent/[.04]'
                      : 'hairline surface-1 border-white/[.06]'
                }`}
              >
                {isPopular && !isCurrent && (
                  <span className="absolute -top-2 right-4 text-[10px] px-2 py-0.5 rounded bg-accent text-accent-foreground font-mono uppercase tracking-wider">
                    popular
                  </span>
                )}

                <div className="flex items-center justify-between">
                  <div className="text-[16px] font-medium">{p.name}</div>
                  {isCurrent && (
                    <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30 font-mono uppercase tracking-wider">
                      {t('screen.badge_current')}
                    </span>
                  )}
                </div>

                <div className="mt-3">
                  {p.monthlyPriceCents <= 0 ? (
                    <div className="text-[28px] font-medium tracking-tight">{t('screen.free')}</div>
                  ) : planPriceCents(p, currency) != null ? (
                    <div className="flex items-baseline gap-1">
                      <span className="text-[28px] font-medium tracking-tight">
                        {formatMoney(planPriceCents(p, currency)!, currency)}
                      </span>
                      <span className="text-[12px] text-zinc-500 font-mono">{t('screen.per_month')}</span>
                    </div>
                  ) : (
                    <div className="text-[14px] text-zinc-500 font-mono">{t('screen.unavailable_in', { currency })}</div>
                  )}
                </div>
                <div className="text-[12px] text-zinc-500 mt-1 font-mono">
                  {p.maxServers != null
                    ? t('screen.max_servers', { count: p.maxServers })
                    : t('screen.unlimited_servers')}
                </div>

                <div className="mt-auto pt-5">
                  <PlanCTA plan={p} me={me} isCurrent={isCurrent} currency={currency} />
                </div>
              </div>
            );
          })}
        </div>

        {/* Matriz de comparação de recursos */}
        {plans.length > 1 && (
          <div className="mt-4">
            <ComparisonMatrix plans={plans} currentCode={currentPlan.code} />
          </div>
        )}
      </div>

      {/* Catálogo de addons */}
      {addons.length > 0 && (
        <div>
          <h2 className="text-[15px] font-medium mb-3">{t('screen.addons_title')}</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {addons.map((a) => {
              const isActive = ent.activeAddonCodes.includes(a.code);
              return (
                <div key={a.code} className="rounded-xl border hairline surface-1 p-5">
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="text-[15px] font-medium">{a.name}</div>
                      <div className="text-[11px] text-zinc-500 mt-0.5 font-mono uppercase tracking-wider">
                        {a.scope === 'per_server' ? t('screen.addon_scope_per_server') : t('screen.addon_scope_workspace')}
                      </div>
                    </div>
                    {isActive && (
                      <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30 font-mono uppercase tracking-wider">
                        {t('screen.badge_active')}
                      </span>
                    )}
                  </div>
                  <ul className="mt-3 space-y-1 text-[12px]">
                    {a.features.map((f) => (
                      <li key={f} className="flex items-baseline gap-2 text-zinc-400 font-mono text-[11.5px]">
                        <span className="text-zinc-600">·</span>
                        {prettifyFeature(f, t)}
                      </li>
                    ))}
                  </ul>
                  <div className="mt-4">
                    <button
                      type="button"
                      disabled
                      title={t('screen.addon_soon_title')}
                      className="w-full h-8 rounded-md border hairline bg-white/[.02] text-zinc-500 text-[12px] font-mono cursor-not-allowed"
                    >
                      {a.monthlyPriceCents > 0
                        ? t('screen.addon_price_soon', { price: formatBRL(a.monthlyPriceCents) })
                        : t('screen.soon')}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Seletor de moeda — aparece só quando os dois gateways estão ativos.
 * O país (via IP) define o default; aqui o usuário corrige se necessário.
 * Persiste via /billing/currency e recarrega pra refletir preços.
 */
function CurrencySwitcher({ current, options }: { current: Currency; options: Currency[] }) {
  const [busy, setBusy] = useState(false);
  const onPick = async (c: Currency) => {
    if (c === current || busy) return;
    setBusy(true);
    try {
      await api.billingSetCurrency(c);
      window.location.reload();
    } catch {
      setBusy(false);
    }
  };
  return (
    <div className="inline-flex rounded-md border hairline overflow-hidden">
      {options.map((c) => (
        <button
          key={c}
          type="button"
          onClick={() => void onPick(c)}
          disabled={busy}
          className={`px-3 h-8 text-[12px] font-mono ${
            c === current
              ? 'bg-accent text-accent-foreground'
              : 'text-zinc-400 hover:bg-white/[.04]'
          } disabled:opacity-50`}
        >
          {c}
        </button>
      ))}
    </div>
  );
}

/** Botão desabilitado padrão (estado "nada a fazer" nos cards). */
function DisabledCTA({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <button
      type="button"
      disabled
      title={title}
      className="w-full h-9 rounded-md border hairline bg-white/[.02] text-zinc-500 text-[12.5px] font-mono cursor-not-allowed"
    >
      {children}
    </button>
  );
}

/**
 * Decide qual ação cabe no card do plano: assinar, concluir checkout
 * pendente (trial/atraso/cancelado), oferta de trial, ou estado
 * desabilitado (plano atual ativo / free / lifetime). Concentra aqui a
 * lógica que antes era um IIFE inline no card.
 */
function PlanCTA({
  plan: p,
  me,
  isCurrent,
  currency,
}: {
  plan: PlanDTO;
  me: BillingMeResponse;
  isCurrent: boolean;
  currency: Currency;
}) {
  const { t } = useTranslation('billing');
  const isFree = p.monthlyPriceCents <= 0;
  const isLifetime = !!me.subscription?.lifetime;
  const subStatus = me.subscription?.status;
  // "Pendente de conversão" = plano pago já é o atual mas ainda não foi
  // pago de fato (trial, atraso, cancelado) → mostra botão pra concluir.
  const needsCheckout =
    isCurrent &&
    !isFree &&
    !isLifetime &&
    (subStatus === 'trialing' ||
      subStatus === 'past_due' ||
      subStatus === 'canceled' ||
      subStatus === 'none');

  if (isFree) {
    return <DisabledCTA>{isCurrent ? t('screen.cta.current_plan') : t('screen.cta.free_plan')}</DisabledCTA>;
  }
  if (isLifetime) {
    return (
      <DisabledCTA title={t('screen.cta.lifetime_title')}>
        {t('screen.cta.lifetime_active')}
      </DisabledCTA>
    );
  }
  if (isCurrent && !needsCheckout) {
    return <DisabledCTA>{t('screen.cta.current_plan')}</DisabledCTA>;
  }
  // Plano pago sem preço na moeda atual → não dá pra cobrar nesse gateway.
  if (planPriceCents(p, currency) == null) {
    return <DisabledCTA title={t('screen.cta.no_price_title', { currency })}>
        {t('screen.unavailable_in', { currency })}
      </DisabledCTA>;
  }

  const label = needsCheckout
    ? subStatus === 'trialing'
      ? t('screen.cta.subscribe_now', { name: p.name })
      : t('screen.cta.finish_subscription', { name: p.name })
    : t('screen.cta.subscribe', { name: p.name });
  // Oferta de trial Pro: só no card Pro, pra quem está no Free e é
  // elegível (admin habilitou + nunca usou).
  const showTrial = p.code === 'pro' && me.trial.available;
  if (showTrial) {
    return (
      <div className="space-y-2">
        <TrialButton days={me.trial.days} />
        <SubscribeButton planCode={p.code} planName={p.name} label={label} currency={currency} />
      </div>
    );
  }
  return <SubscribeButton planCode={p.code} planName={p.name} label={label} currency={currency} />;
}

/**
 * Matriz de comparação de recursos: linhas = capacidades, colunas =
 * planos. A linha "Servidores" mostra o limite; as demais marcam ✓/—.
 * A ordem das capacidades é canônica (mais básicas primeiro) e só
 * inclui o que algum plano oferece. `*` (founder) liga tudo.
 */
function ComparisonMatrix({ plans, currentCode }: { plans: PlanDTO[]; currentCode: string }) {
  const { t } = useTranslation('billing');
  const ORDER = [
    'monitoring.read',
    'agent.read',
    'agent.install',
    'alerts.read',
    'monitoring.probes',
    'agent.shell',
    'agent.shell.schedule',
    'security.read',
    'backups.read',
    'cpanel.whm',
    'cpanel.upgrade',
    'cpanel.backups',
    'plesk.api',
    'plesk.upgrade',
    'plesk.backups',
  ];
  const has = (p: PlanDTO, f: string) => p.features.includes('*') || p.features.includes(f);
  const rows = ORDER.filter((f) => plans.some((p) => has(p, f)));

  return (
    <div className="rounded-xl border hairline surface-1 overflow-x-auto">
      <table className="w-full text-[12.5px] border-collapse">
        <thead>
          <tr className="border-b border-white/[.08]">
            <th className="text-left font-medium text-zinc-400 px-4 py-2.5">{t('screen.compare_features')}</th>
            {plans.map((p) => (
              <th
                key={p.code}
                className={`px-4 py-2.5 text-center font-medium whitespace-nowrap ${
                  p.code === currentCode ? 'text-accent' : 'text-zinc-300'
                }`}
              >
                {p.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr className="border-b border-white/[.05]">
            <td className="px-4 py-2 text-zinc-300">{t('screen.servers')}</td>
            {plans.map((p) => (
              <td key={p.code} className="px-4 py-2 text-center font-mono text-zinc-200">
                {p.maxServers ?? '∞'}
              </td>
            ))}
          </tr>
          {rows.map((f) => (
            <tr key={f} className="border-b border-white/[.05] last:border-0">
              <td className="px-4 py-2 text-zinc-300">{prettifyFeature(f, t)}</td>
              {plans.map((p) => (
                <td key={p.code} className="px-4 py-2 text-center">
                  {has(p, f) ? (
                    <span className="text-emerald-400">✓</span>
                  ) : (
                    <span className="text-zinc-600">—</span>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function formatBRL(cents: number): string {
  return fmtCurrency(cents / 100, 'BRL');
}

function formatMoney(cents: number, currency: Currency): string {
  return fmtCurrency(cents / 100, currency);
}

function daysUntil(iso: string): number {
  const ms = new Date(iso).getTime() - Date.now();
  return Math.ceil(ms / (1000 * 60 * 60 * 24));
}

/** Traduz feature code pra label legível no card de plano. */
// Os textos vivem em `billing:screen.features.<code com _ no lugar de .>`
// (`*` → `all`). Code desconhecido aparece cru.
function prettifyFeature(code: string, t: TFunction<'billing'>): string {
  const key = code === '*' ? 'all' : code.replace(/\./g, '_');
  return t(`screen.features.${key}`, { defaultValue: code });
}

/**
 * Botão "Iniciar trial Pro" — concessão interna (sem gateway). Promove
 * o workspace pro Pro em modo trialing por N dias. Recarrega a tela ao
 * concluir pra refletir o novo plano/uso.
 */
function TrialButton({ days }: { days: number }) {
  const { t } = useTranslation('billing');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const onClick = async () => {
    setLoading(true);
    setErr(null);
    try {
      await api.billingStartTrial();
      window.location.reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setLoading(false);
    }
  };

  return (
    <div>
      <button
        type="button"
        onClick={() => void onClick()}
        disabled={loading}
        className="w-full h-9 rounded-md bg-accent text-accent-foreground text-[12.5px] font-medium hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed transition-opacity"
      >
        {loading ? t('screen.cta.activating_trial') : t('screen.cta.start_trial', { days })}
      </button>
      {err && <div className="mt-2 text-[11.5px] text-rose-300 font-mono">{err}</div>}
    </div>
  );
}

/**
 * Botão "Assinar" — chama o backend, recebe a URL hospedada do
 * AbacatePay e redireciona o usuário pra concluir o pagamento. Em
 * caso de erro (gateway off, sem credenciais), mostra mensagem inline
 * abaixo do botão sem travar a página.
 */
function SubscribeButton({
  planCode,
  planName,
  label,
  currency,
}: {
  planCode: string;
  planName: string;
  label?: string;
  currency: Currency;
}) {
  const { t } = useTranslation('billing');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const onClick = async () => {
    setLoading(true);
    setErr(null);
    try {
      const r = await api.billingCheckoutSubscription({
        planCode,
        currency,
        // PIX em assinatura recorrente exige "PIX Automático" aprovado no
        // Banco Central — feature opt-in da conta AbacatePay. Enquanto
        // não estiver liberada, só CARD funciona. (Stripe ignora `methods`.)
        methods: ['CARD'],
        returnUrl: `${window.location.origin}/billing`,
      });
      // Redireciona pro checkout hospedado do gateway (AbacatePay/Stripe).
      window.location.href = r.url;
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setLoading(false);
    }
  };

  return (
    <div>
      <button
        type="button"
        onClick={() => void onClick()}
        disabled={loading}
        className="w-full h-9 rounded-md bg-accent text-accent-foreground text-[12.5px] font-medium hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed transition-opacity"
      >
        {loading ? t('screen.cta.preparing_checkout') : (label ?? t('screen.cta.subscribe', { name: planName }))}
      </button>
      {err && (
        <div className="mt-2 text-[11.5px] text-rose-300 font-mono">{err}</div>
      )}
    </div>
  );
}
