/**
 * Administração → CVE Feeds.
 *
 * Liga/desliga cada fonte de vulnerabilidade (NVD, CISA KEV, cve.now,
 * OSV, GHSA, advisories de distro, MSRC), mostra a última sincronização e o
 * último erro de cada uma, e guarda as chaves opcionais. Também mostra
 * estatísticas do catálogo e o log dos últimos syncs.
 *
 * Chaves são só de escrita: a API devolve apenas se existe (`has*`).
 * Campo em branco = não altera; o botão "remover" limpa.
 */

import { useCallback, useEffect, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type {
  CveCatalogSummary,
  CveSettingsDTO,
  CveSettingsUpdateInput,
  CveTestResult,
  VulnSourceKey,
  VulnSourceStatusDTO,
} from '@repo/types';
import { api } from '@/lib/api';
import { fmtDateTime, fmtNumber } from '@/lib/intl';
import { Btn, Card } from '@/components/ui';
import { I } from '@/components/icons';

type SourceFlag =
  | 'nvdEnabled'
  | 'kevEnabled'
  | 'cveNowEnabled'
  | 'osvEnabled'
  | 'ghsaEnabled'
  | 'distroEnabled'
  | 'msrcEnabled';

const SOURCE_ROWS: Array<{ key: VulnSourceKey; flag: SourceFlag; name: string; url: string }> = [
  { key: 'nvd', flag: 'nvdEnabled', name: 'NVD', url: 'https://nvd.nist.gov' },
  {
    key: 'cisa-kev',
    flag: 'kevEnabled',
    name: 'CISA KEV',
    url: 'https://www.cisa.gov/known-exploited-vulnerabilities-catalog',
  },
  { key: 'cve-now', flag: 'cveNowEnabled', name: 'cve.now', url: 'https://cve.now' },
  { key: 'distro', flag: 'distroEnabled', name: 'USN · RHSA · DSA', url: 'https://ubuntu.com/security/notices' },
  { key: 'msrc', flag: 'msrcEnabled', name: 'Microsoft MSRC', url: 'https://msrc.microsoft.com/update-guide' },
  { key: 'osv', flag: 'osvEnabled', name: 'OSV.dev', url: 'https://osv.dev' },
  { key: 'ghsa', flag: 'ghsaEnabled', name: 'GitHub Advisories', url: 'https://github.com/advisories' },
];

const ALL_FLAGS_ON: Record<SourceFlag, boolean> = {
  nvdEnabled: true,
  kevEnabled: true,
  cveNowEnabled: true,
  osvEnabled: true,
  ghsaEnabled: true,
  distroEnabled: true,
  msrcEnabled: true,
};

function fmtInterval(min: number): string {
  if (min >= 60 && min % 60 === 0) return `${min / 60} h`;
  return `${min} min`;
}

export function CveSettingsScreen() {
  const { t } = useTranslation('ops', { keyPrefix: 'cve_settings' });
  const { t: tOps } = useTranslation('ops');
  const [settings, setSettings] = useState<CveSettingsDTO | null>(null);
  const [summary, setSummary] = useState<CveCatalogSummary | null>(null);
  const [sources, setSources] = useState<VulnSourceStatusDTO[]>([]);
  const [syncRunning, setSyncRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Form state
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [githubTokenInput, setGithubTokenInput] = useState('');
  const [cveNowKeyInput, setCveNowKeyInput] = useState('');
  const [flags, setFlags] = useState<Record<SourceFlag, boolean>>(ALL_FLAGS_ON);
  const [osvIncludeUnfixed, setOsvIncludeUnfixed] = useState(false);
  const [syncEnabled, setSyncEnabled] = useState(true);
  const [syncIntervalMin, setSyncIntervalMin] = useState(60);
  const [initialBackfillDays, setInitialBackfillDays] = useState(365);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<CveTestResult | null>(null);
  const [syncing, setSyncing] = useState(false);

  const reload = useCallback(async () => {
    try {
      const r = await api.adminGetCve();
      setSettings(r.settings);
      setSummary(r.summary);
      setSources(r.sources);
      setSyncRunning(r.syncRunning);
      setFlags({
        nvdEnabled: r.settings.nvdEnabled,
        kevEnabled: r.settings.kevEnabled,
        cveNowEnabled: r.settings.cveNowEnabled,
        osvEnabled: r.settings.osvEnabled,
        ghsaEnabled: r.settings.ghsaEnabled,
        distroEnabled: r.settings.distroEnabled,
        msrcEnabled: r.settings.msrcEnabled,
      });
      setOsvIncludeUnfixed(r.settings.osvIncludeUnfixed);
      setSyncEnabled(r.settings.syncEnabled);
      setSyncIntervalMin(r.settings.syncIntervalMin);
      setInitialBackfillDays(r.settings.initialBackfillDays);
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

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.adminUpdateCve({
        // Só envia apiKey se o user digitou algo (vazio = não toca).
        // Pra limpar, ele digita um espaço ou usa o botão "remover".
        ...(apiKeyInput.trim() ? { nvdApiKey: apiKeyInput.trim() } : {}),
        ...(githubTokenInput.trim() ? { githubToken: githubTokenInput.trim() } : {}),
        ...(cveNowKeyInput.trim() ? { cveNowApiKey: cveNowKeyInput.trim() } : {}),
        ...flags,
        osvIncludeUnfixed,
        syncEnabled,
        syncIntervalMin,
        initialBackfillDays,
      });
      setApiKeyInput('');
      setGithubTokenInput('');
      setCveNowKeyInput('');
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleClearKey = async () => {
    if (!confirm(t('confirm_remove_key'))) {
      return;
    }
    setSaving(true);
    try {
      await api.adminUpdateCve({ nvdApiKey: null });
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleClearSecret = async (patch: CveSettingsUpdateInput, confirmText: string) => {
    if (!confirm(confirmText)) return;
    setSaving(true);
    try {
      await api.adminUpdateCve(patch);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      // Se o user digitou algo no input, testa esse valor. Senão testa
      // a key salva no banco (servidor decide).
      const result = await api.adminTestCveKey(
        apiKeyInput.trim() ? apiKeyInput.trim() : undefined,
      );
      setTestResult(result);
    } catch (err) {
      setTestResult({
        ok: false,
        rateLimit: '',
        latencyMs: 0,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      await api.adminSyncCve();
      // Refresh em 10s pra mostrar progresso do log.
      setTimeout(() => void reload(), 10_000);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncing(false);
    }
  };

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">{tOps('common.loading')}</div>;
  }

  return (
    <div className="p-5 space-y-5 max-w-4xl">
      <div>
        <h1 className="text-[22px] font-medium tracking-tight">CVE Feeds</h1>
        <p className="text-[13px] text-zinc-500 mt-0.5">
          <Trans
            t={t}
            i18nKey="intro"
            components={{
              nvd: <a href="https://nvd.nist.gov" target="_blank" rel="noreferrer" className="underline hover:text-zinc-300" />,
              kev: <a href="https://www.cisa.gov/known-exploited-vulnerabilities-catalog" target="_blank" rel="noreferrer" className="underline hover:text-zinc-300" />,
              osv: <a href="https://osv.dev" target="_blank" rel="noreferrer" className="underline hover:text-zinc-300" />,
              ghsa: <a href="https://github.com/advisories" target="_blank" rel="noreferrer" className="underline hover:text-zinc-300" />,
            }}
          />
        </p>
      </div>

      {error && (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
          {error}
        </div>
      )}

      {/* Stats do catálogo */}
      {summary && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <StatCard label={t('stat_total')} value={summary.total} />
            <StatCard
              label={t('stat_critical')}
              value={summary.bySeverity.critical}
              tone="critical"
            />
            <StatCard label={t('stat_high')} value={summary.bySeverity.high} tone="high" />
            <StatCard
              label={t('stat_kev')}
              value={summary.inCisaKev}
              tone="kev"
            />
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-2 font-mono">
              {t('advisories_heading')}
            </div>
            <div className="grid grid-cols-3 gap-3">
              <StatCard label="Ubuntu USNs" value={summary.advisories.ubuntu} />
              <StatCard label="RedHat RHSAs" value={summary.advisories.rhel} />
              <StatCard label="Debian DSAs" value={summary.advisories.debian} />
            </div>
          </div>
        </>
      )}

      {/* Form de configuração */}
      <Card className="p-5">
        <form onSubmit={handleSave} className="space-y-4">
          <h2 className="text-[15px] font-medium">{t('config_title')}</h2>

          {/* API key */}
          <div>
            <label className="block text-[10.5px] uppercase tracking-wider text-zinc-500 mb-1 font-mono">
              NVD API Key {settings?.hasApiKey && <span className="text-emerald-400 normal-case tracking-normal">{t('key_configured')}</span>}
            </label>
            <div className="flex gap-2">
              <input
                type="password"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={settings?.hasApiKey ? t('key_placeholder_keep') : t('key_placeholder_new')}
                className="flex-1 h-10 rounded-md border hairline bg-black/20 px-3 text-[13px] font-mono text-zinc-100 ring-accent"
                autoComplete="off"
              />
              <Btn
                type="button"
                variant="ghost"
                size="md"
                disabled={testing}
                onClick={() => void handleTest()}
              >
                {testing ? t('testing') : t('test')}
              </Btn>
              {settings?.hasApiKey && (
                <Btn
                  type="button"
                  variant="ghost"
                  size="md"
                  disabled={saving}
                  onClick={() => void handleClearKey()}
                  title={t('remove_key_title')}
                >
                  <I.X size={12} />
                </Btn>
              )}
            </div>
            <p className="text-[11px] text-zinc-500 mt-1">
              <Trans
                t={t}
                i18nKey="key_help"
                components={{
                  link: (
                    <a
                      href="https://nvd.nist.gov/developers/request-an-api-key"
                      target="_blank"
                      rel="noreferrer"
                      className="underline hover:text-zinc-300"
                    />
                  ),
                }}
              />
            </p>
            {testResult && (
              <div
                className={`mt-2 rounded border px-3 py-2 text-[11.5px] font-mono ${
                  testResult.ok
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                }`}
              >
                {testResult.ok ? '✓' : '✗'}{' '}
                {testResult.ok
                  ? t('test_ok', {
                      latency: testResult.latencyMs,
                      rateLimit: testResult.rateLimit,
                      total: testResult.totalResults ?? 0,
                    })
                  : t('test_fail', { error: testResult.error })}
              </div>
            )}
          </div>

          <SecretField
            label={t('github_token_label')}
            configuredLabel={t('key_configured')}
            configured={!!settings?.hasGithubToken}
            value={githubTokenInput}
            onChange={setGithubTokenInput}
            placeholder={settings?.hasGithubToken ? t('key_placeholder_keep') : t('github_token_placeholder')}
            help={t('github_token_help')}
            removeTitle={t('remove_key_title')}
            disabled={saving}
            onRemove={() => void handleClearSecret({ githubToken: null }, t('confirm_remove_github_token'))}
          />

          <SecretField
            label={t('cve_now_key_label')}
            configuredLabel={t('key_configured')}
            configured={!!settings?.hasCveNowApiKey}
            value={cveNowKeyInput}
            onChange={setCveNowKeyInput}
            placeholder={settings?.hasCveNowApiKey ? t('key_placeholder_keep') : t('key_placeholder_new')}
            help={t('cve_now_key_help')}
            removeTitle={t('remove_key_title')}
            disabled={saving}
            onRemove={() => void handleClearSecret({ cveNowApiKey: null }, t('confirm_remove_cve_now_key'))}
          />

          {/* Fontes */}
          <div className="pt-2">
            <div className="flex items-baseline justify-between mb-1">
              <h3 className="text-[13px] font-medium">{t('sources_title')}</h3>
              {syncRunning && (
                <span className="text-[11px] text-amber-300 font-mono">{t('sync_running')}</span>
              )}
            </div>
            <p className="text-[11px] text-zinc-500 mb-2">{t('sources_help')}</p>
            <div className="rounded-md border hairline overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
                  <tr>
                    <th className="text-left font-medium px-3 py-2 border-b hairline w-[44px]">{t('src_col_on')}</th>
                    <th className="text-left font-medium px-3 py-2 border-b hairline">{t('src_col_source')}</th>
                    <th className="text-left font-medium px-3 py-2 border-b hairline w-[90px]">{t('src_col_interval')}</th>
                    <th className="text-left font-medium px-3 py-2 border-b hairline w-[150px]">{t('src_col_last_sync')}</th>
                    <th className="text-left font-medium px-3 py-2 border-b hairline">{t('src_col_last_error')}</th>
                  </tr>
                </thead>
                <tbody>
                  {SOURCE_ROWS.map((row) => {
                    const st = sources.find((x) => x.key === row.key);
                    return (
                      <tr key={row.key} className="border-b hairline last:border-b-0 align-top">
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            aria-label={t('src_toggle_aria', { source: row.name })}
                            checked={flags[row.flag]}
                            onChange={(e) => setFlags((f) => ({ ...f, [row.flag]: e.target.checked }))}
                            className="accent-[color:var(--accent)] w-4 h-4 mt-0.5"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <a
                            href={row.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-zinc-200 hover:text-zinc-100 underline underline-offset-2"
                          >
                            {row.name}
                          </a>
                          <div className="text-[11px] text-zinc-500 mt-0.5">{t(`src_desc.${row.key}`)}</div>
                        </td>
                        <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-400 tabnum">
                          {st ? fmtInterval(st.intervalMin) : '—'}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-400">
                          {st?.lastOkAt ? fmtDateTime(st.lastOkAt) : t('src_never')}
                        </td>
                        <td
                          className="px-3 py-2 text-[11.5px] text-rose-300 break-words max-w-[260px]"
                          title={st?.lastError ?? ''}
                        >
                          {st?.lastError ? (
                            <>
                              {st.lastRunAt && (
                                <span className="font-mono text-zinc-500">{fmtDateTime(st.lastRunAt)} · </span>
                              )}
                              {st.lastError.slice(0, 160)}
                            </>
                          ) : (
                            <span className="text-zinc-600">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <label className="inline-flex items-start gap-2 mt-3 text-[12.5px] cursor-pointer">
              <input
                type="checkbox"
                checked={osvIncludeUnfixed}
                onChange={(e) => setOsvIncludeUnfixed(e.target.checked)}
                className="accent-[color:var(--accent)] w-4 h-4 mt-0.5"
              />
              <span>
                {t('osv_unfixed_label')}
                <span className="block text-[11px] text-zinc-500">{t('osv_unfixed_help')}</span>
              </span>
            </label>
            <p className="text-[11px] text-zinc-500 mt-2">{t('privacy_note')}</p>
          </div>

          {/* Sync settings */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
            <div>
              <label className="block text-[10.5px] uppercase tracking-wider text-zinc-500 mb-1 font-mono">
                {t('auto_sync')}
              </label>
              <label className="inline-flex items-center gap-2 h-10 text-[13px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={syncEnabled}
                  onChange={(e) => setSyncEnabled(e.target.checked)}
                  className="accent-[color:var(--accent)] w-4 h-4"
                />
                <span>{syncEnabled ? t('sync_on') : t('sync_off')}</span>
              </label>
            </div>
            <div>
              <label className="block text-[10.5px] uppercase tracking-wider text-zinc-500 mb-1 font-mono">
                {t('interval')}
              </label>
              <input
                type="number"
                value={syncIntervalMin}
                onChange={(e) => setSyncIntervalMin(parseInt(e.target.value, 10) || 60)}
                min={15}
                max={1440}
                className="w-full h-10 rounded-md border hairline bg-black/20 px-3 text-[13px] font-mono text-zinc-100 ring-accent tabnum"
              />
            </div>
            <div>
              <label className="block text-[10.5px] uppercase tracking-wider text-zinc-500 mb-1 font-mono">
                {t('backfill')}
              </label>
              <input
                type="number"
                value={initialBackfillDays}
                onChange={(e) => setInitialBackfillDays(parseInt(e.target.value, 10) || 365)}
                min={1}
                max={730}
                className="w-full h-10 rounded-md border hairline bg-black/20 px-3 text-[13px] font-mono text-zinc-100 ring-accent tabnum"
              />
            </div>
          </div>

          {/* Save + sync now */}
          <div className="flex items-center justify-between pt-3 border-t hairline">
            <div className="text-[11px] text-zinc-500 font-mono">
              {settings?.updatedAt && (
                <>
                  {t('last_change', { datetime: fmtDateTime(settings.updatedAt) })}
                  {settings.updatedBy && ` · ${settings.updatedBy}`}
                </>
              )}
            </div>
            <div className="flex gap-2">
              <Btn
                type="button"
                variant="ghost"
                size="md"
                disabled={syncing}
                onClick={() => void handleSyncNow()}
                title={t('sync_now_title')}
              >
                <I.Refresh size={12} className={syncing ? 'animate-spin' : ''} />
                {syncing ? t('starting') : t('sync_now')}
              </Btn>
              <Btn type="submit" variant="primary" size="md" disabled={saving}>
                {saving ? t('saving') : t('save')}
              </Btn>
            </div>
          </div>
        </form>
      </Card>

      {/* Recent logs */}
      {summary && summary.recentLogs.length > 0 && (
        <Card className="p-0 overflow-hidden">
          <div className="px-4 py-3 border-b hairline">
            <h2 className="text-[14px] font-medium">{t('recent_syncs')}</h2>
          </div>
          <table className="w-full text-[12px]">
            <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
              <tr>
                <th className="text-left font-medium px-3 py-2.5 border-b hairline w-[150px]">{t('col_start')}</th>
                <th className="text-left font-medium px-3 py-2.5 border-b hairline w-[100px]">{t('col_source')}</th>
                <th className="text-left font-medium px-3 py-2.5 border-b hairline w-[60px]">{t('col_status')}</th>
                <th className="text-right font-medium px-3 py-2.5 border-b hairline w-[80px]">{t('col_duration')}</th>
                <th className="text-right font-medium px-3 py-2.5 border-b hairline w-[80px]">{t('col_items')}</th>
                <th className="text-right font-medium px-3 py-2.5 border-b hairline w-[80px]">{t('col_new')}</th>
                <th className="text-left font-medium px-3 py-2.5 border-b hairline">{t('col_error')}</th>
              </tr>
            </thead>
            <tbody>
              {summary.recentLogs.map((l, i) => (
                <tr key={i} className="border-b hairline last:border-b-0">
                  <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-400">
                    {fmtDateTime(l.startedAt)}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-300">{l.source}</td>
                  <td className="px-3 py-2">
                    {l.ok ? (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30 font-mono uppercase tracking-wider">
                        ok
                      </span>
                    ) : (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30 font-mono uppercase tracking-wider">
                        fail
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-400 text-right tabnum">
                    {l.durationSec != null ? `${l.durationSec}s` : '—'}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-400 text-right tabnum">
                    {l.itemsFetched}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11.5px] text-emerald-300 text-right tabnum">
                    {l.itemsInserted > 0 ? `+${l.itemsInserted}` : '—'}
                  </td>
                  <td className="px-3 py-2 text-[11.5px] text-rose-300 truncate max-w-[300px]" title={l.error ?? ''}>
                    {l.error ?? ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}

function SecretField({
  label,
  configuredLabel,
  configured,
  value,
  onChange,
  placeholder,
  help,
  removeTitle,
  disabled,
  onRemove,
}: {
  label: string;
  configuredLabel: string;
  configured: boolean;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  help: string;
  removeTitle: string;
  disabled: boolean;
  onRemove: () => void;
}) {
  return (
    <div>
      <label className="block text-[10.5px] uppercase tracking-wider text-zinc-500 mb-1 font-mono">
        {label}{' '}
        {configured && <span className="text-emerald-400 normal-case tracking-normal">{configuredLabel}</span>}
      </label>
      <div className="flex gap-2">
        <input
          type="password"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="flex-1 h-10 rounded-md border hairline bg-black/20 px-3 text-[13px] font-mono text-zinc-100 ring-accent"
          autoComplete="off"
        />
        {configured && (
          <Btn type="button" variant="ghost" size="md" disabled={disabled} onClick={onRemove} title={removeTitle}>
            <I.X size={12} />
          </Btn>
        )}
      </div>
      <p className="text-[11px] text-zinc-500 mt-1">{help}</p>
    </div>
  );
}

function StatCard({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: 'critical' | 'high' | 'kev';
}) {
  const color =
    tone === 'critical'
      ? 'text-rose-300'
      : tone === 'kev'
        ? 'text-amber-300'
        : tone === 'high'
          ? 'text-orange-300'
          : 'text-zinc-200';
  return (
    <Card className="p-3">
      <div className="text-[10px] uppercase tracking-wider text-zinc-500 font-mono">{label}</div>
      <div className={`text-[24px] font-semibold mt-1 tabnum ${color}`}>{fmtNumber(value)}</div>
    </Card>
  );
}
