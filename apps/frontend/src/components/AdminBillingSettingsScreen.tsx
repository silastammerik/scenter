/**
 * Administração → Billing (AbacatePay).
 *
 * Duas tabs:
 *   • Configuração — credenciais, ambiente, kill switch, registrar webhook
 *   • Eventos — log unificado de webhooks recebidos + chamadas saindo
 *     (audit + debug). Útil pra ver erros do gateway sem abrir o stdout.
 *
 * Pattern dos secrets: campo mostra `***` mascarado; submit envia `***`
 * pra preservar valor atual, ou o valor digitado pra sobrescrever, ou
 * string vazia pra limpar. Backend valida.
 */

import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  BillingEventDetail,
  BillingEventRow,
  BillingProvider,
  BillingSettingsDTO,
  BillingSettingsResponse,
} from '@repo/types';
import { api } from '@/lib/api';
import { Btn, Card, Tabs, type TabSpec } from '@/components/ui';
import { I } from '@/components/icons';

const MASKED = '***';

type SubTab = 'config' | 'events';

export function AdminBillingSettingsScreen() {
  const { t } = useTranslation('admin', { keyPrefix: 'billing' });
  const [tab, setTab] = useState<SubTab>('config');
  const tabs: TabSpec[] = [
    { id: 'config', label: t('tab_config') },
    { id: 'events', label: t('tab_events') },
  ];

  return (
    <div className="p-5 max-w-5xl mx-auto w-full">
      <div className="mb-4">
        <h1 className="text-[26px] font-medium tracking-tight">{t('title')}</h1>
        <p className="text-[13px] text-zinc-500 mt-1">{t('subtitle')}</p>
      </div>
      <Tabs tabs={tabs} value={tab} onChange={(id) => setTab(id as SubTab)} />
      <div className="mt-5">
        {tab === 'config' && <BillingConfigSection />}
        {tab === 'events' && <BillingEventsSection />}
      </div>
    </div>
  );
}

// ── Tab 1: Configuração ─────────────────────────────────────────────
const PROVIDER_LABELS: Record<BillingProvider, string> = {
  abacatepay: 'AbacatePay (BRL · PIX)',
  stripe: 'Stripe (USD)',
};

function BillingConfigSection() {
  const { t } = useTranslation('admin', { keyPrefix: 'billing' });
  const [resp, setResp] = useState<BillingSettingsResponse | null>(null);
  const [provider, setProvider] = useState<BillingProvider>('abacatepay');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      setResp(await api.adminGetBilling());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  if (loading) return <div className="text-zinc-500 text-[12.5px] font-mono">{t('loading')}</div>;

  const current = resp?.gateways.find((g) => g.provider === provider) ?? null;

  return (
    <>
      {error && (
        <div className="mb-3 rounded-md border border-rose-500/40 bg-rose-500/10 text-rose-200 px-3 py-2 text-[12.5px]">
          {error}
        </div>
      )}
      {info && (
        <div className="mb-3 rounded-md border border-emerald-500/40 bg-emerald-500/10 text-emerald-200 px-3 py-2 text-[12.5px]">
          {info}
        </div>
      )}

      {/* Seletor de gateway */}
      <div className="flex gap-2 mb-4">
        {(['abacatepay', 'stripe'] as BillingProvider[]).map((p) => {
          const g = resp?.gateways.find((x) => x.provider === p);
          return (
            <button
              key={p}
              type="button"
              onClick={() => setProvider(p)}
              className={`px-3 py-1.5 rounded-md text-[12.5px] border hairline inline-flex items-center gap-2 ${
                provider === p
                  ? 'bg-amber-500/15 text-amber-200 border-amber-500/40'
                  : 'text-zinc-400 hover:bg-white/[.04]'
              }`}
            >
              {PROVIDER_LABELS[p]}
              <span
                className={`w-1.5 h-1.5 rounded-full ${g?.active ? 'bg-emerald-400' : 'bg-zinc-600'}`}
                title={g?.active ? 'ativo' : 'inativo'}
              />
            </button>
          );
        })}
      </div>

      {current && (
        <GatewayForm
          key={provider}
          gateway={current}
          onSaved={(r) => {
            setResp(r);
            setInfo(t('saved'));
          }}
          onError={setError}
          onInfo={setInfo}
          clearMessages={() => {
            setError(null);
            setInfo(null);
          }}
        />
      )}

      {resp && (
        <TrialCard
          trialEnabled={resp.trialEnabled}
          trialDays={resp.trialDays}
          onSaved={(r) => {
            setResp(r);
            setInfo(t('saved'));
          }}
          onError={setError}
          clearMessages={() => {
            setError(null);
            setInfo(null);
          }}
        />
      )}
    </>
  );
}

// Form de um gateway específico.
function GatewayForm({
  gateway,
  onSaved,
  onError,
  onInfo,
  clearMessages,
}: {
  gateway: BillingSettingsDTO;
  onSaved: (r: BillingSettingsResponse) => void;
  onError: (msg: string) => void;
  onInfo: (msg: string) => void;
  clearMessages: () => void;
}) {
  const { t } = useTranslation('admin', { keyPrefix: 'billing' });
  const isStripe = gateway.provider === 'stripe';
  const [apiKey, setApiKey] = useState(gateway.apiKeySet ? MASKED : '');
  const [publishableKey, setPublishableKey] = useState(gateway.publishableKeySet ? MASKED : '');
  const [webhookSecret, setWebhookSecret] = useState(gateway.webhookSecretSet ? MASKED : '');
  const [environment, setEnvironment] = useState<'dev' | 'live'>(gateway.environment);
  const [active, setActive] = useState(gateway.active);
  const [saving, setSaving] = useState(false);
  const [registering, setRegistering] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    clearMessages();
    try {
      const after = await api.adminUpdateBilling({
        provider: gateway.provider,
        apiKey,
        ...(isStripe ? { publishableKey } : {}),
        webhookSecret,
        environment,
        active,
      });
      onSaved(after);
      const g = after.gateways.find((x) => x.provider === gateway.provider);
      if (g) {
        setApiKey(g.apiKeySet ? MASKED : '');
        setPublishableKey(g.publishableKeySet ? MASKED : '');
        setWebhookSecret(g.webhookSecretSet ? MASKED : '');
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateSecret = () => {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    setWebhookSecret(
      Array.from(bytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join(''),
    );
    onInfo(t('secret_generated'));
  };

  const handleRegisterWebhook = async () => {
    setRegistering(true);
    clearMessages();
    try {
      const after = await api.adminRegisterBillingWebhook(gateway.provider);
      onSaved(after);
      const g = after.gateways.find((x) => x.provider === gateway.provider);
      // No Stripe o signing secret pode ter sido (re)gerado no registro.
      if (g) setWebhookSecret(g.webhookSecretSet ? MASKED : '');
      onInfo(t('webhook_registered', { id: g?.webhookId ?? '' }));
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setRegistering(false);
    }
  };

  return (
    <Card className="p-4 sm:p-5 space-y-4">
      <form onSubmit={handleSave} className="space-y-4">
        <label className="flex items-center gap-3 text-[13px] text-zinc-200 cursor-pointer">
          <input
            type="checkbox"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
            className="w-4 h-4 accent-amber-500"
          />
          <span className="flex-1">
            <div>{t('active_label')}</div>
            <div className="text-[11.5px] text-zinc-500">{t('active_hint')}</div>
          </span>
        </label>

        <div>
          <label className="block text-[11.5px] uppercase tracking-wider text-zinc-500 mb-1.5">
            {t('environment_label')}
          </label>
          <div className="flex gap-2">
            {(['dev', 'live'] as const).map((env) => (
              <button
                key={env}
                type="button"
                onClick={() => setEnvironment(env)}
                className={`px-3 py-1.5 rounded-md text-[12.5px] border hairline ${
                  environment === env
                    ? 'bg-amber-500/15 text-amber-200 border-amber-500/40'
                    : 'text-zinc-400 hover:bg-white/[.04]'
                }`}
              >
                {t(`env_${env}`)}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-zinc-500 mt-1.5">{t('environment_hint')}</p>
        </div>

        <div>
          <label className="block text-[11.5px] uppercase tracking-wider text-zinc-500 mb-1.5">
            {isStripe ? t('stripe_secret_key_label', { defaultValue: 'Secret key (sk_...)' }) : t('api_key_label')}
          </label>
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={t('api_key_placeholder')}
            autoComplete="new-password"
            className="w-full h-9 rounded-md border hairline bg-[#070709] text-zinc-100 px-3 text-[12.5px] font-mono outline-none focus:ring-1 focus:ring-amber-500/40"
          />
          <p className="text-[11px] text-zinc-500 mt-1">{t('api_key_hint')}</p>
        </div>

        {isStripe && (
          <div>
            <label className="block text-[11.5px] uppercase tracking-wider text-zinc-500 mb-1.5">
              {t('stripe_publishable_key_label', { defaultValue: 'Publishable key (pk_...)' })}
            </label>
            <input
              type="text"
              value={publishableKey}
              onChange={(e) => setPublishableKey(e.target.value)}
              placeholder="pk_live_..."
              autoComplete="off"
              className="w-full h-9 rounded-md border hairline bg-[#070709] text-zinc-100 px-3 text-[12.5px] font-mono outline-none focus:ring-1 focus:ring-amber-500/40"
            />
            <p className="text-[11px] text-zinc-500 mt-1">
              {t('stripe_publishable_key_hint', {
                defaultValue: 'Chave pública do Stripe — pode ser exposta no front.',
              })}
            </p>
          </div>
        )}

        <div>
          <label className="block text-[11.5px] uppercase tracking-wider text-zinc-500 mb-1.5">
            {isStripe
              ? t('stripe_webhook_secret_label', { defaultValue: 'Webhook signing secret (whsec_...)' })
              : t('webhook_secret_label')}
          </label>
          <div className="flex gap-2">
            <input
              type="password"
              value={webhookSecret}
              onChange={(e) => setWebhookSecret(e.target.value)}
              placeholder={t('webhook_secret_placeholder')}
              autoComplete="new-password"
              className="flex-1 h-9 rounded-md border hairline bg-[#070709] text-zinc-100 px-3 text-[12.5px] font-mono outline-none focus:ring-1 focus:ring-amber-500/40"
            />
            {!isStripe && (
              <button
                type="button"
                onClick={handleGenerateSecret}
                className="h-9 px-3 rounded-md border hairline text-[12px] text-zinc-200 hover:bg-white/[.04] inline-flex items-center gap-1.5 shrink-0"
              >
                <I.Refresh size={12} />
                {t('generate_secret')}
              </button>
            )}
          </div>
          <p className="text-[11px] text-zinc-500 mt-1">
            {isStripe
              ? t('stripe_webhook_secret_hint', {
                  defaultValue: 'Preenchido automaticamente ao registrar o webhook (botão abaixo).',
                })
              : t('webhook_secret_hint')}
          </p>
        </div>

        <div>
          <label className="block text-[11.5px] uppercase tracking-wider text-zinc-500 mb-1.5">
            {t('webhook_url_label')}
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              readOnly
              value={gateway.webhookEndpointUrl}
              className="flex-1 h-9 rounded-md border hairline bg-[#0a0a0c] text-zinc-300 px-3 text-[11.5px] font-mono outline-none"
            />
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(gateway.webhookEndpointUrl);
                onInfo(t('copied'));
              }}
              className="h-9 px-3 rounded-md border hairline text-[12px] text-zinc-200 hover:bg-white/[.04] inline-flex items-center gap-1.5 shrink-0"
            >
              <I.Copy size={12} />
              {t('copy')}
            </button>
          </div>
          <p className="text-[11px] text-zinc-500 mt-1">{t('webhook_url_hint')}</p>
        </div>

        <div className="flex flex-wrap gap-2 pt-2 border-t hairline">
          <Btn type="submit" variant="primary" disabled={saving}>
            {saving ? t('saving') : t('save')}
          </Btn>
          <Btn
            type="button"
            variant="outline"
            onClick={() => void handleRegisterWebhook()}
            disabled={registering || !active}
          >
            {registering ? t('registering') : t('register_webhook')}
          </Btn>
        </div>

        {gateway.webhookId && (
          <div className="text-[11px] text-zinc-500 font-mono pt-1">
            {t('current_webhook_id', { id: gateway.webhookId })}
          </div>
        )}
        {gateway.updatedAt && (
          <div className="text-[11px] text-zinc-600 font-mono">
            {t('last_update', {
              date: new Date(gateway.updatedAt).toLocaleString(),
              user: gateway.updatedBy ?? '—',
            })}
          </div>
        )}
      </form>
    </Card>
  );
}

// Card de configuração global de trial (não pertence a nenhum gateway).
function TrialCard({
  trialEnabled: initialEnabled,
  trialDays: initialDays,
  onSaved,
  onError,
  clearMessages,
}: {
  trialEnabled: boolean;
  trialDays: number;
  onSaved: (r: BillingSettingsResponse) => void;
  onError: (msg: string) => void;
  clearMessages: () => void;
}) {
  const { t } = useTranslation('admin', { keyPrefix: 'billing' });
  const [trialEnabled, setTrialEnabled] = useState(initialEnabled);
  const [trialDays, setTrialDays] = useState(initialDays);
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    clearMessages();
    try {
      onSaved(await api.adminUpdateBillingTrial({ trialEnabled, trialDays }));
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="p-4 sm:p-5 mt-4">
      <form onSubmit={handleSave} className="space-y-3">
        <div className="text-[13px] font-medium text-zinc-200">
          {t('trial_section_title', { defaultValue: 'Trial Pro (pós-signup)' })}
        </div>
        <label className="flex items-center gap-3 text-[13px] text-zinc-200 cursor-pointer">
          <input
            type="checkbox"
            checked={trialEnabled}
            onChange={(e) => setTrialEnabled(e.target.checked)}
            className="w-4 h-4 accent-amber-500"
          />
          <span className="flex-1">
            <div>{t('trial_enabled_label')}</div>
            <div className="text-[11.5px] text-zinc-500">{t('trial_enabled_hint')}</div>
          </span>
        </label>
        <div className={trialEnabled ? '' : 'opacity-50 pointer-events-none'}>
          <label className="block text-[11.5px] uppercase tracking-wider text-zinc-500 mb-1.5">
            {t('trial_days_label')}
          </label>
          <input
            type="number"
            min={1}
            max={90}
            value={trialDays}
            onChange={(e) => setTrialDays(Math.max(1, Math.min(90, Number(e.target.value) || 1)))}
            className="w-28 h-9 rounded-md border hairline bg-[#070709] text-zinc-100 px-3 text-[12.5px] font-mono outline-none focus:ring-1 focus:ring-amber-500/40"
          />
          <p className="text-[11px] text-zinc-500 mt-1">{t('trial_days_hint')}</p>
        </div>
        <Btn type="submit" variant="primary" disabled={saving}>
          {saving ? t('saving') : t('save')}
        </Btn>
      </form>
    </Card>
  );
}

// ── Tab 2: Eventos ──────────────────────────────────────────────────
function BillingEventsSection() {
  const { t, i18n } = useTranslation('admin', { keyPrefix: 'billing' });
  const [rows, setRows] = useState<BillingEventRow[] | null>(null);
  const [filter, setFilter] = useState<'' | 'webhook' | 'outgoing'>('');
  const [statusFilter, setStatusFilter] = useState<'' | 'ok' | 'error'>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<BillingEventDetail | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.adminListBillingEvents({
        type: filter || undefined,
        status: statusFilter || undefined,
        limit: 200,
      });
      setRows(r.rows);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [filter, statusFilter]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const handleOpen = async (row: BillingEventRow) => {
    setSelectedKey(row.publicId);
    setSelected(null);
    try {
      const d = await api.adminGetBillingEvent(row.publicId);
      setSelected(d);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const dateFmt = new Intl.DateTimeFormat(i18n.language || 'pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <select
          value={filter}
          onChange={(e) => setFilter(e.target.value as typeof filter)}
          className="h-8 rounded-md border hairline bg-[#070709] text-zinc-100 px-2 text-[12px] outline-none focus:ring-1 focus:ring-amber-500/40"
        >
          <option value="">{t('events.filter_all')}</option>
          <option value="webhook">{t('events.filter_webhook')}</option>
          <option value="outgoing">{t('events.filter_outgoing')}</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
          className="h-8 rounded-md border hairline bg-[#070709] text-zinc-100 px-2 text-[12px] outline-none focus:ring-1 focus:ring-amber-500/40"
        >
          <option value="">{t('events.status_all')}</option>
          <option value="ok">{t('events.status_ok')}</option>
          <option value="error">{t('events.status_error')}</option>
        </select>
        <button
          type="button"
          onClick={() => void reload()}
          disabled={loading}
          className="h-8 px-2.5 rounded-md border hairline text-[12px] text-zinc-200 hover:bg-white/[.04] inline-flex items-center gap-1.5"
        >
          <I.Refresh size={12} className={loading ? 'animate-spin' : ''} />
          {t('events.refresh')}
        </button>
        <span className="text-[11px] text-zinc-500 font-mono ml-auto">
          {rows ? t('events.count', { count: rows.length }) : ''}
        </span>
      </div>

      {error && (
        <div className="mb-3 rounded-md border border-rose-500/40 bg-rose-500/10 text-rose-200 px-3 py-2 text-[12.5px]">
          {error}
        </div>
      )}

      <div className="rounded-md border hairline overflow-hidden">
        <table className="w-full text-[12px]">
          <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
            <tr>
              <th className="text-left font-medium px-3 py-2 border-b hairline">{t('events.col_when')}</th>
              <th className="text-left font-medium px-3 py-2 border-b hairline">{t('events.col_kind')}</th>
              <th className="text-left font-medium px-3 py-2 border-b hairline">{t('events.col_type')}</th>
              <th className="text-left font-medium px-3 py-2 border-b hairline">{t('events.col_status')}</th>
              <th className="text-left font-medium px-3 py-2 border-b hairline">{t('events.col_summary')}</th>
            </tr>
          </thead>
          <tbody>
            {rows && rows.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-8 text-center text-zinc-500">
                  {t('events.empty')}
                </td>
              </tr>
            )}
            {rows?.map((r) => {
              const isSel = selectedKey === r.publicId;
              return (
                <tr
                  key={r.publicId}
                  onClick={() => void handleOpen(r)}
                  className={`border-b hairline last:border-b-0 cursor-pointer hover:bg-white/[.025] ${
                    isSel ? 'bg-white/[.04]' : ''
                  }`}
                >
                  <td className="px-3 py-1.5 font-mono text-[11px] text-zinc-400 whitespace-nowrap">
                    {dateFmt.format(new Date(r.when))}
                  </td>
                  <td className="px-3 py-1.5">
                    <span
                      className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono uppercase tracking-wider ${
                        r.kind === 'webhook'
                          ? 'bg-violet-500/15 text-violet-200 ring-1 ring-violet-500/30'
                          : 'bg-sky-500/15 text-sky-200 ring-1 ring-sky-500/30'
                      }`}
                    >
                      {r.kind === 'webhook' ? '↓ webhook' : '↑ outgoing'}
                    </span>
                  </td>
                  <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-200">
                    {r.kind === 'webhook' ? r.eventType : `${r.method} ${r.path}`}
                  </td>
                  <td className="px-3 py-1.5">
                    {r.ok ? (
                      <span className="text-emerald-300 font-mono text-[11px]">✓ ok</span>
                    ) : (
                      <span className="text-rose-300 font-mono text-[11px]">✗ erro</span>
                    )}
                  </td>
                  <td className="px-3 py-1.5 font-mono text-[11px] text-zinc-400 truncate max-w-md">
                    {r.summary}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {selectedKey && (
        <EventDetailModal
          detail={selected}
          onClose={() => {
            setSelected(null);
            setSelectedKey(null);
          }}
        />
      )}
    </>
  );
}

function EventDetailModal({
  detail,
  onClose,
}: {
  detail: BillingEventDetail | null;
  onClose: () => void;
}) {
  const { t } = useTranslation('admin', { keyPrefix: 'billing' });
  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-[#0a0a0c] border hairline rounded-lg max-w-3xl w-full max-h-[calc(100vh-2rem)] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 h-11 border-b hairline">
          <h3 className="text-[14px] font-medium text-zinc-100">{t('events.detail_title')}</h3>
          <button
            type="button"
            onClick={onClose}
            className="text-zinc-500 hover:text-zinc-200"
            aria-label={t('events.close')}
          >
            <I.X size={14} />
          </button>
        </div>
        <div className="p-4 space-y-3 text-[12px]">
          {!detail ? (
            <div className="text-zinc-500 font-mono">{t('events.loading')}</div>
          ) : detail.kind === 'webhook' ? (
            <>
              <Field label={t('events.field_event_id')} value={detail.eventId} mono />
              <Field label={t('events.field_event_type')} value={detail.eventType} mono />
              <Field label={t('events.field_received_at')} value={detail.receivedAt} mono />
              <Field label={t('events.field_processed_at')} value={detail.processedAt ?? '—'} mono />
              {detail.error && <Field label={t('events.field_error')} value={detail.error} tone="error" />}
              <PayloadBlock label={t('events.field_payload')} value={detail.payload} />
            </>
          ) : (
            <>
              <Field label={t('events.field_method')} value={`${detail.method} ${detail.path}`} mono />
              <Field
                label={t('events.field_status')}
                value={`HTTP ${detail.status} · ${detail.durationMs}ms`}
                mono
                tone={detail.status >= 200 && detail.status < 300 ? undefined : 'error'}
              />
              <Field label={t('events.field_created_at')} value={detail.createdAt} mono />
              {detail.workspaceId != null && (
                <Field label={t('events.field_workspace')} value={`#${detail.workspaceId}`} mono />
              )}
              {detail.error && <Field label={t('events.field_error')} value={detail.error} tone="error" />}
              <PayloadBlock label={t('events.field_request_body')} value={detail.requestBody} />
              <PayloadBlock label={t('events.field_response_body')} value={detail.responseBody} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  mono,
  tone,
}: {
  label: string;
  value: string;
  mono?: boolean;
  tone?: 'error';
}) {
  return (
    <div>
      <div className="text-[10.5px] uppercase tracking-wider text-zinc-500 mb-0.5">{label}</div>
      <div
        className={`${mono ? 'font-mono text-[11.5px]' : 'text-[12.5px]'} ${
          tone === 'error' ? 'text-rose-300' : 'text-zinc-200'
        } break-all`}
      >
        {value}
      </div>
    </div>
  );
}

function PayloadBlock({ label, value }: { label: string; value: unknown }) {
  if (value == null) return null;
  const formatted = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return (
    <div>
      <div className="text-[10.5px] uppercase tracking-wider text-zinc-500 mb-1">{label}</div>
      <pre className="rounded-md border hairline bg-[#070709] text-zinc-200 px-3 py-2 text-[11px] font-mono whitespace-pre-wrap break-all overflow-x-auto max-h-80">
        {formatted}
      </pre>
    </div>
  );
}
