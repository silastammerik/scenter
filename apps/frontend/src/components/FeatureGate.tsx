/**
 * Componentes de gating na UI.
 *
 *   <FeatureGate code="alerts.read">…</FeatureGate>
 *      Renderiza children só se o user tem a feature. Senão, opcional
 *      `fallback` (ex: <UpgradeBadge/>).
 *
 *   <UpgradeBadge feature="cpanel.upgrade" />
 *      Chip discreto "🔒 Pro" / "🔒 Addon cPanel" pra mostrar onde o
 *      paywall está. Click leva pra /billing.
 *
 *   <PlanRibbon />
 *      Banner topo da app quando o plano é trial / past_due.
 *
 *  Os componentes são tolerantes a `loading` — durante o primeiro
 *  fetch, `FeatureGate` esconde o conteúdo (evita flash). Quando o
 *  entitlements carrega, vira o estado real.
 */

import type { ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { useEntitlements } from '@/lib/EntitlementsContext';
import { I } from '@/components/icons';
// Navigate via History API + custom event — `router.ts` escuta
// `popstate`/`pushstate`. Tola, mas evita acoplar com o hook
// `useRouter()` (que precisa de context).
function navigate(path: string) {
  window.history.pushState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

interface FeatureGateProps {
  code: string;
  serverId?: string;
  /** Renderizado quando feature está bloqueada. Default = não-renderiza nada. */
  fallback?: ReactNode;
  /** Mostra fallback enquanto loading? Default false (não mostra nada). */
  showFallbackOnLoading?: boolean;
  children: ReactNode;
}

export function FeatureGate({
  code,
  serverId,
  fallback = null,
  showFallbackOnLoading = false,
  children,
}: FeatureGateProps) {
  const { has, loading } = useEntitlements();
  if (loading) return showFallbackOnLoading ? <>{fallback}</> : null;
  if (has(code, serverId)) return <>{children}</>;
  return <>{fallback}</>;
}

interface UpgradeBadgeProps {
  feature?: string;
  /** Label custom, ex: "Pro", "Addon cPanel". Default deriva do feature. */
  label?: string;
  className?: string;
}

/**
 * Chip "🔒 Pro" clicável que leva pro /billing (ou /pricing quando o
 * user ainda não tem subscription). Pra ser plugado lado-a-lado com um
 * botão desabilitado, ex:
 *
 *   <FeatureGate code="cpanel.upgrade" fallback={<UpgradeBadge feature="cpanel.upgrade" />}>
 *     <Btn>Atualizar cPanel</Btn>
 *   </FeatureGate>
 */
export function UpgradeBadge({ feature, label, className }: UpgradeBadgeProps) {
  const { t } = useTranslation('billing');
  const display = label ?? deriveLabel(feature);
  return (
    <button
      type="button"
      onClick={() => navigate('/billing')}
      className={
        className ??
        'inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono ' +
          'bg-amber-500/10 text-amber-300 ring-1 ring-amber-500/30 hover:bg-amber-500/20 transition-colors'
      }
      title={t('gate.upgrade_title')}
    >
      🔒 {display}
    </button>
  );
}

interface FeatureLockedProps {
  /**
   * Código da feature bloqueada (ex: 'security.read'). Quando informado,
   * usa a copy persuasiva específica em `common:feature_locked.by_feature.<code>`
   * (cai no texto genérico se não houver). Title/body explícitos vencem.
   */
  feature?: string;
  /** Título custom — vence o lookup por feature. */
  title?: string;
  /** Corpo custom — vence o lookup por feature. */
  body?: string;
  /** Wrapper className — default `p-5 max-w-2xl`. */
  className?: string;
}

/**
 * Estado de "recurso bloqueado pelo plano" — card amigável com CTA de
 * upgrade e copy orientada a benefício (atrai o upgrade em vez de só
 * dizer "é Pro"). Use no lugar de mostrar o erro 402 cru quando o user
 * não tem a feature. Renderize após um pré-check com `has(code)`:
 *
 *   if (!has('security.read')) return <FeatureLocked feature="security.read" />;
 */
export function FeatureLocked({ feature, title, body, className }: FeatureLockedProps) {
  const { t } = useTranslation('common', { keyPrefix: 'feature_locked' });
  // Copy específica por feature, com fallback no texto genérico.
  const resolvedTitle =
    title ?? (feature ? t(`by_feature.${feature}.title`, { defaultValue: t('title') }) : t('title'));
  const resolvedBody =
    body ?? (feature ? t(`by_feature.${feature}.body`, { defaultValue: t('body') }) : t('body'));
  return (
    <div className={className ?? 'p-5 max-w-2xl'}>
      <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.04] p-6 text-center space-y-3">
        <div className="inline-flex items-center justify-center w-11 h-11 rounded-full bg-amber-500/10 text-amber-300 ring-1 ring-amber-500/30">
          <I.Lock size={18} />
        </div>
        <div className="text-[16px] font-medium text-zinc-100">{resolvedTitle}</div>
        <p className="text-[13px] text-zinc-400 leading-relaxed max-w-md mx-auto">{resolvedBody}</p>
        <div className="pt-1">
          <button
            type="button"
            onClick={() => navigate('/billing')}
            className="inline-flex items-center gap-1.5 px-4 h-9 rounded-md bg-accent text-accent-foreground text-[12.5px] font-medium hover:opacity-90 transition-opacity"
          >
            {t('upgrade')} <I.ArrowR size={13} />
          </button>
        </div>
      </div>
    </div>
  );
}

function deriveLabel(feature?: string): string {
  if (!feature) return 'Upgrade';
  if (feature.startsWith('cpanel.')) return 'Addon cPanel';
  if (feature.startsWith('plesk.')) return 'Addon Plesk';
  return 'Pro';
}

/**
 * Banner persistente quando a subscription está em trial ou past_due.
 * Renderize no topo da App (acima da sidebar/header). Não mostra nada
 * pro plano founder (sem expiração) ou Free puro.
 */
export function PlanRibbon() {
  const { t } = useTranslation('billing');
  const { data } = useEntitlements();
  if (!data) return null;
  if (data.lifetime) return null;

  if (data.status === 'trialing' && data.trialEndsAt) {
    const daysLeft = daysUntil(data.trialEndsAt);
    if (daysLeft < 0) return null; // trial expirado já cai pra free
    return (
      <div className="w-full bg-amber-500/10 text-amber-200 ring-1 ring-amber-500/30 px-4 py-2 text-[12.5px] flex items-center justify-between gap-3">
        <span>
          <Trans
            t={t}
            i18nKey="gate.trial_ribbon"
            count={daysLeft}
            values={{ plan: data.plan.name }}
            components={{ strong: <strong /> }}
          />
        </span>
        <button
          type="button"
          onClick={() => navigate('/billing')}
          className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-100 transition-colors"
        >
          {t('gate.view_plan')}
        </button>
      </div>
    );
  }

  if (data.status === 'past_due') {
    return (
      <div className="w-full bg-rose-500/10 text-rose-200 ring-1 ring-rose-500/30 px-4 py-2 text-[12.5px] flex items-center justify-between gap-3">
        <span>
          <Trans
            t={t}
            i18nKey="gate.past_due"
            values={{ plan: data.plan.name }}
            components={{ strong: <strong /> }}
          />
        </span>
        <button
          type="button"
          onClick={() => navigate('/billing')}
          className="px-2 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 transition-colors"
        >
          {t('gate.settle')}
        </button>
      </div>
    );
  }

  return null;
}

function daysUntil(iso: string): number {
  const ms = new Date(iso).getTime() - Date.now();
  return Math.ceil(ms / (1000 * 60 * 60 * 24));
}
