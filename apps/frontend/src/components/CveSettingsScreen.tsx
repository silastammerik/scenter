/**
 * Administração → CVE Feeds.
 *
 * Configura a chave do NVD + parâmetros do sync (intervalo, backfill,
 * kill switch). Mostra estatísticas do catálogo (total, severidade,
 * CISA KEV) e log dos últimos syncs.
 *
 * Pattern do form: igual ao SMTP — API key vai como "(deixe em branco
 * pra não alterar)". String vazia explícita = limpa.
 */

import { useCallback, useEffect, useState } from 'react';
import type { CveCatalogSummary, CveSettingsDTO, CveTestResult } from '@repo/types';
import { api } from '@/lib/api';
import { Btn, Card } from '@/components/ui';
import { I } from '@/components/icons';

export function CveSettingsScreen() {
  const [settings, setSettings] = useState<CveSettingsDTO | null>(null);
  const [summary, setSummary] = useState<CveCatalogSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Form state
  const [apiKeyInput, setApiKeyInput] = useState('');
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
        syncEnabled,
        syncIntervalMin,
        initialBackfillDays,
      });
      setApiKeyInput('');
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleClearKey = async () => {
    if (!confirm('Remover a API key salva? O sync seguirá funcionando, mas com rate limit baixo (5 req/30s).')) {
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
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">carregando…</div>;
  }

  return (
    <div className="p-5 space-y-5 max-w-4xl">
      <div>
        <h1 className="text-[22px] font-medium tracking-tight">CVE Feeds</h1>
        <p className="text-[13px] text-zinc-500 mt-0.5">
          Sincronização de vulnerabilidades do <a href="https://nvd.nist.gov" target="_blank" rel="noreferrer" className="underline hover:text-zinc-300">NVD</a> e
          {' '}<a href="https://www.cisa.gov/known-exploited-vulnerabilities-catalog" target="_blank" rel="noreferrer" className="underline hover:text-zinc-300">CISA KEV</a>.
          Base dos alertas de segurança que cruzam pacotes dos seus servidores.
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
            <StatCard label="Total CVEs" value={summary.total} />
            <StatCard
              label="Críticas"
              value={summary.bySeverity.critical}
              tone="critical"
            />
            <StatCard label="Altas" value={summary.bySeverity.high} tone="high" />
            <StatCard
              label="CISA KEV (em exploração)"
              value={summary.inCisaKev}
              tone="kev"
            />
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-2 font-mono">
              advisories de distro · fixes confirmados por release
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
          <h2 className="text-[15px] font-medium">Configuração</h2>

          {/* API key */}
          <div>
            <label className="block text-[10.5px] uppercase tracking-wider text-zinc-500 mb-1 font-mono">
              NVD API Key {settings?.hasApiKey && <span className="text-emerald-400 normal-case tracking-normal">✓ configurada</span>}
            </label>
            <div className="flex gap-2">
              <input
                type="password"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={settings?.hasApiKey ? '••••••••••••••••  (deixe em branco pra não alterar)' : 'cole sua API key aqui'}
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
                {testing ? 'testando…' : 'Testar'}
              </Btn>
              {settings?.hasApiKey && (
                <Btn
                  type="button"
                  variant="ghost"
                  size="md"
                  disabled={saving}
                  onClick={() => void handleClearKey()}
                  title="Remover key salva"
                >
                  <I.X size={12} />
                </Btn>
              )}
            </div>
            <p className="text-[11px] text-zinc-500 mt-1">
              Salva criptografada no banco · nunca devolvida pela API · obtenha gratuita em{' '}
              <a
                href="https://nvd.nist.gov/developers/request-an-api-key"
                target="_blank"
                rel="noreferrer"
                className="underline hover:text-zinc-300"
              >
                nvd.nist.gov/developers
              </a>
              . Sem key: 5 req/30s. Com key: 50 req/30s (10x mais rápido).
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
                  ? `NVD respondeu em ${testResult.latencyMs}ms · ${testResult.rateLimit} · ${testResult.totalResults ?? 0} CVE(s) na janela 24h`
                  : `falhou: ${testResult.error}`}
              </div>
            )}
          </div>

          {/* Sync settings */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
            <div>
              <label className="block text-[10.5px] uppercase tracking-wider text-zinc-500 mb-1 font-mono">
                sync automático
              </label>
              <label className="inline-flex items-center gap-2 h-10 text-[13px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={syncEnabled}
                  onChange={(e) => setSyncEnabled(e.target.checked)}
                  className="accent-[color:var(--accent)] w-4 h-4"
                />
                <span>{syncEnabled ? 'ativo · loop horário rodando' : 'desativado'}</span>
              </label>
            </div>
            <div>
              <label className="block text-[10.5px] uppercase tracking-wider text-zinc-500 mb-1 font-mono">
                intervalo (min)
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
                backfill inicial (dias)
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
                  última alteração: {new Date(settings.updatedAt).toLocaleString('pt-BR')}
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
                title="Dispara um sync NVD + KEV agora em background"
              >
                <I.Refresh size={12} className={syncing ? 'animate-spin' : ''} />
                {syncing ? 'iniciando…' : 'Sincronizar agora'}
              </Btn>
              <Btn type="submit" variant="primary" size="md" disabled={saving}>
                {saving ? 'salvando…' : 'Salvar'}
              </Btn>
            </div>
          </div>
        </form>
      </Card>

      {/* Recent logs */}
      {summary && summary.recentLogs.length > 0 && (
        <Card className="p-0 overflow-hidden">
          <div className="px-4 py-3 border-b hairline">
            <h2 className="text-[14px] font-medium">Últimos syncs</h2>
          </div>
          <table className="w-full text-[12px]">
            <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
              <tr>
                <th className="text-left font-medium px-3 py-2.5 border-b hairline w-[150px]">início</th>
                <th className="text-left font-medium px-3 py-2.5 border-b hairline w-[100px]">source</th>
                <th className="text-left font-medium px-3 py-2.5 border-b hairline w-[60px]">status</th>
                <th className="text-right font-medium px-3 py-2.5 border-b hairline w-[80px]">duração</th>
                <th className="text-right font-medium px-3 py-2.5 border-b hairline w-[80px]">items</th>
                <th className="text-right font-medium px-3 py-2.5 border-b hairline w-[80px]">+ novo</th>
                <th className="text-left font-medium px-3 py-2.5 border-b hairline">erro</th>
              </tr>
            </thead>
            <tbody>
              {summary.recentLogs.map((l, i) => (
                <tr key={i} className="border-b hairline last:border-b-0">
                  <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-400">
                    {new Date(l.startedAt).toLocaleString('pt-BR')}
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
      <div className={`text-[24px] font-semibold mt-1 tabnum ${color}`}>{value.toLocaleString('pt-BR')}</div>
    </Card>
  );
}
