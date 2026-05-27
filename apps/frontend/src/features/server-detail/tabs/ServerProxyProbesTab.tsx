/**
 * Aba "Conectividade" do ServerDetail — gerencia probes HTTP/ping agendados
 * via proxy outbound. Cada probe gera time-series em `ProxyProbeResult`,
 * que vira gráfico de latência no card individual.
 *
 * Probes saem do backend (não do agent), através do proxy global em
 * /admin/proxy — útil pra testar conectividade externa sem depender
 * do agent estar online.
 *
 * Sub-componentes:
 *   - ProxyProbeCard: card de 1 probe com gráfico de latência + ações
 *   - ProxyProbeForm: modal de criar/editar probe (Modal genérico)
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ProxyProbeResultPoint, ScheduledProxyProbeDTO, ServerDTO } from '@repo/types';
import { api } from '@/lib/api';
import { Btn, Card } from '@/components/ui';
import { I } from '@/components/icons';
import { HelpLink } from '@/components/HelpLink';
import { Modal } from '@/components/Modal';
import { LineChart } from '@/components/LineChart';
import { formatAge, useNowTick } from '@/hooks/useServers';

export function ServerProxyProbesTab({ dto }: { dto: ServerDTO }) {
  const { t } = useTranslation('server', { keyPrefix: 'probes_tab' });
  const [probes, setProbes] = useState<ScheduledProxyProbeDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ScheduledProxyProbeDTO | null>(null);
  const now = useNowTick();

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await api.listProxyProbes(dto.id);
      setProbes(r);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [dto.id]);

  useEffect(() => {
    void load();
    const tk = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(tk);
  }, [load]);

  async function toggleEnabled(p: ScheduledProxyProbeDTO) {
    try {
      const u = await api.updateProxyProbe(dto.id, p.id, { enabled: !p.enabled });
      setProbes((arr) => arr.map((x) => (x.id === u.id ? u : x)));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }
  async function runNow(p: ScheduledProxyProbeDTO) {
    try {
      await api.runProxyProbeNow(dto.id, p.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }
  async function remove(p: ScheduledProxyProbeDTO) {
    if (!window.confirm(t('confirm_delete', { name: p.name }))) return;
    try {
      await api.deleteProxyProbe(dto.id, p.id);
      setProbes((arr) => arr.filter((x) => x.id !== p.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="p-5 max-w-5xl mx-auto w-full space-y-4">
      <Card className="p-4 text-[12.5px] text-zinc-400 leading-relaxed">
        {t('intro')}
      </Card>

      <div className="flex items-center justify-between">
        <h2 className="text-[15px] font-medium">
          {t('title')} <span className="text-zinc-500 text-[12px] ml-1">({probes.length})</span>
          <span className="ml-2 inline-block align-middle">
            <HelpLink anchor="probes" />
          </span>
        </h2>
        <Btn
          variant="primary"
          size="sm"
          onClick={() => {
            setEditing(null);
            setFormOpen(true);
          }}
        >
          <I.External size={12} /> {t('new_probe')}
        </Btn>
      </div>

      {error && (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-2 text-[12px] text-rose-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="text-zinc-500 font-mono text-[12.5px]">{t('loading')}</div>
      ) : probes.length === 0 ? (
        <Card className="p-6 text-center text-[12.5px] text-zinc-500">{t('empty_state')}</Card>
      ) : (
        <div className="space-y-3">
          {probes.map((p) => (
            <ProxyProbeCard
              key={p.id}
              serverPublicId={dto.id}
              probe={p}
              now={now}
              onToggle={() => void toggleEnabled(p)}
              onRunNow={() => void runNow(p)}
              onEdit={() => {
                setEditing(p);
                setFormOpen(true);
              }}
              onDelete={() => void remove(p)}
            />
          ))}
        </div>
      )}

      {formOpen && (
        <ProxyProbeForm
          dto={dto}
          editing={editing}
          onClose={() => setFormOpen(false)}
          onSaved={(saved) => {
            setFormOpen(false);
            setProbes((arr) => {
              const idx = arr.findIndex((x) => x.id === saved.id);
              if (idx === -1) return [saved, ...arr];
              const next = arr.slice();
              next[idx] = saved;
              return next;
            });
          }}
        />
      )}
    </div>
  );
}

/** Card de 1 probe — header com último status + gráfico de latência. */
function ProxyProbeCard({
  serverPublicId,
  probe,
  now,
  onToggle,
  onRunNow,
  onEdit,
  onDelete,
}: {
  serverPublicId: string;
  probe: ScheduledProxyProbeDTO;
  now: number;
  onToggle: () => void;
  onRunNow: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation('server', { keyPrefix: 'probes_tab' });
  const [points, setPoints] = useState<ProxyProbeResultPoint[]>([]);
  const [sinceMin, setSinceMin] = useState<number>(180);
  const [loadingPts, setLoadingPts] = useState(true);

  const loadPoints = useCallback(async () => {
    setLoadingPts(true);
    try {
      const r = await api.listProxyProbeResults(serverPublicId, probe.id, sinceMin);
      setPoints(r);
    } catch {
      /* silencia */
    } finally {
      setLoadingPts(false);
    }
  }, [serverPublicId, probe.id, sinceMin]);

  useEffect(() => {
    void loadPoints();
    const tk = window.setInterval(() => void loadPoints(), 30_000);
    return () => window.clearInterval(tk);
  }, [loadPoints]);

  const chartPoints = useMemo(
    () =>
      points.map((p) => ({
        t: p.at,
        v: p.ok && p.latencyMs != null ? p.latencyMs : null,
      })),
    [points],
  );

  const okCount = points.filter((p) => p.ok).length;
  const total = points.length;
  const uptime = total > 0 ? Math.round((okCount / total) * 100) : null;
  const lastMs = probe.lastRunAt ? new Date(probe.lastRunAt).getTime() : null;
  const nextMs = new Date(probe.nextRunAt).getTime();

  const dotClass = !probe.enabled
    ? 'bg-zinc-500'
    : probe.lastOk === true
      ? 'bg-emerald-400'
      : probe.lastOk === false
        ? 'bg-rose-400'
        : 'bg-amber-400';

  return (
    <Card className="overflow-hidden">
      <div className="px-4 h-11 border-b hairline flex items-center gap-2 flex-wrap">
        <span className={`inline-block w-2 h-2 rounded-full ${dotClass}`} />
        <span className="text-[13px] font-medium">{probe.name}</span>
        <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-white/[.05] text-zinc-300 ring-1 ring-white/10">
          {probe.cronExpr}
        </span>
        {!probe.enabled && (
          <span className="text-[11px] px-1.5 py-0.5 rounded bg-zinc-700/60 text-zinc-300">
            {t('paused_badge')}
          </span>
        )}
        <span className="font-mono text-[11px] text-zinc-500 truncate flex-1 min-w-0">
          → {probe.target}
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <Btn size="sm" variant="ghost" onClick={onRunNow}>
            {t('ping_now')}
          </Btn>
          <Btn size="sm" variant="ghost" onClick={onToggle}>
            {probe.enabled ? t('pause') : t('activate')}
          </Btn>
          <Btn size="sm" variant="ghost" onClick={onEdit}>
            {t('edit')}
          </Btn>
          <Btn size="sm" variant="ghost" onClick={onDelete}>
            <I.X size={11} />
          </Btn>
        </div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-[200px_1fr] gap-4 p-4">
        <dl className="text-[12px] font-mono space-y-1.5">
          <div className="flex justify-between gap-2">
            <dt className="text-zinc-500">{t('label_last')}</dt>
            <dd className="text-zinc-200 text-right">
              {probe.lastLatencyMs != null ? `${probe.lastLatencyMs} ms` : '—'}
              {probe.lastOk === true && <span className="text-emerald-300 ml-1">{t('last_ok_suffix')}</span>}
              {probe.lastOk === false && <span className="text-rose-300 ml-1">{t('last_fail_suffix')}</span>}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-zinc-500">{t('label_loss')}</dt>
            <dd className="text-zinc-200">
              {probe.lastStatus != null ? `${(probe.lastStatus / 100).toFixed(0)}%` : '—'}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-zinc-500">{t('label_ago')}</dt>
            <dd className="text-zinc-200">
              {lastMs ? `${formatAge(lastMs, now)}` : '—'}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-zinc-500">{t('label_next')}</dt>
            <dd className="text-zinc-200">
              {probe.enabled ? t('next_in', { age: formatAge(nextMs, now) }) : '—'}
            </dd>
          </div>
          <div className="flex justify-between gap-2 pt-1 border-t hairline">
            <dt className="text-zinc-500">{t('label_uptime')}</dt>
            <dd
              className={`text-right ${
                uptime == null
                  ? 'text-zinc-500'
                  : uptime >= 99
                    ? 'text-emerald-300'
                    : uptime >= 95
                      ? 'text-amber-300'
                      : 'text-rose-300'
              }`}
            >
              {uptime == null ? '—' : `${uptime}%`}
              <span className="text-zinc-500 ml-1 text-[11px]">({total})</span>
            </dd>
          </div>
          {probe.lastError && (
            <div className="pt-1 border-t hairline">
              <div className="text-zinc-500 mb-0.5">{t('label_error')}</div>
              <div className="text-[11px] text-rose-200 break-words">{probe.lastError}</div>
            </div>
          )}
        </dl>
        <div className="min-w-0">
          <div className="flex items-center justify-between mb-1">
            <div className="text-[11px] text-zinc-500 font-mono">{t('latency_title')}</div>
            <select
              value={sinceMin}
              onChange={(e) => setSinceMin(Number(e.target.value))}
              className="text-[11px] font-mono rounded border hairline bg-[#070709] text-zinc-300 px-1.5 py-0.5"
            >
              <option value={60}>1h</option>
              <option value={180}>3h</option>
              <option value={720}>12h</option>
              <option value={1440}>24h</option>
              <option value={10080}>7d</option>
            </select>
          </div>
          {loadingPts && points.length === 0 ? (
            <div className="h-[120px] grid place-items-center text-zinc-600 text-[11px] font-mono">
              {t('loading')}
            </div>
          ) : points.length === 0 ? (
            <div className="h-[120px] grid place-items-center text-zinc-600 text-[11.5px] font-mono">
              {t('no_samples')}
            </div>
          ) : (
            <LineChart
              points={chartPoints}
              width={520}
              height={120}
              color="var(--accent)"
              unit="ms"
            />
          )}
        </div>
      </div>
    </Card>
  );
}

function ProxyProbeForm({
  dto,
  editing,
  onClose,
  onSaved,
}: {
  dto: ServerDTO;
  editing: ScheduledProxyProbeDTO | null;
  onClose: () => void;
  onSaved: (p: ScheduledProxyProbeDTO) => void;
}) {
  const { t } = useTranslation('server', { keyPrefix: 'probes_tab' });
  const cronPresets: Array<{ label: string; expr: string; hint: string }> = [
    { label: t('cron_presets.every_5min'), expr: '*/5 * * * *', hint: t('cron_presets.every_5min_hint') },
    { label: t('cron_presets.every_15min'), expr: '*/15 * * * *', hint: t('cron_presets.every_15min_hint') },
    { label: t('cron_presets.every_hour'), expr: '0 * * * *', hint: t('cron_presets.every_hour_hint') },
    { label: t('cron_presets.daily_03utc'), expr: '0 3 * * *', hint: t('cron_presets.daily_03utc_hint') },
    { label: t('cron_presets.daily_06utc'), expr: '0 6 * * *', hint: t('cron_presets.daily_06utc_hint') },
    { label: t('cron_presets.weekly_sun_04utc'), expr: '0 4 * * 0', hint: t('cron_presets.weekly_sun_04utc_hint') },
  ];
  const [name, setName] = useState(editing?.name ?? 'Ping');
  const [target, setTarget] = useState(editing?.target ?? dto.hostname);
  const [cronExpr, setCronExpr] = useState(editing?.cronExpr ?? '* * * * *');
  const [timeoutSec, setTimeoutSec] = useState<string>(String(editing?.timeoutSec ?? 8));
  const [enabled, setEnabled] = useState(editing?.enabled ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Tenta extrair IP do servidor pra preset "Pingar IP".
  const primaryIp = dto.latestSnapshot?.primaryIp ?? null;

  async function save() {
    setError(null);
    if (!name.trim()) return setError(t('form.errors.name_required'));
    if (!target.trim()) return setError(t('form.errors.target_required'));
    if (!/^[a-zA-Z0-9._:\-]+$/.test(target.trim())) {
      return setError(t('form.errors.target_invalid'));
    }
    const tn = Number(timeoutSec);
    if (!Number.isFinite(tn) || tn < 1 || tn > 60) return setError(t('form.errors.timeout_range'));
    setBusy(true);
    try {
      const payload = {
        name: name.trim(),
        target: target.trim(),
        cronExpr: cronExpr.trim(),
        timeoutSec: Math.round(tn),
        enabled,
      };
      const saved = editing
        ? await api.updateProxyProbe(dto.id, editing.id, payload)
        : await api.createProxyProbe(dto.id, payload);
      onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={editing ? t('form.title_edit', { name: editing.name }) : t('form.title_new')}
      onClose={() => !busy && onClose()}
    >
      <div className="space-y-3 text-[13px]">
        <div>
          <label className="text-[12px] text-zinc-400 block mb-1">{t('form.field_name')}</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
          />
        </div>
        <div>
          <label className="text-[12px] text-zinc-400 block mb-1">{t('form.field_target')}</label>
          <input
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder={dto.hostname}
            className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
          />
          <div className="mt-1 flex flex-wrap gap-1 text-[11px]">
            <button
              type="button"
              onClick={() => setTarget(dto.hostname)}
              className="px-1.5 py-0.5 rounded border hairline hover:bg-white/[.05] text-zinc-300"
              title={t('form.preset_hostname_tooltip')}
            >
              {t('form.preset_hostname')}
            </button>
            {primaryIp && (
              <button
                type="button"
                onClick={() => setTarget(primaryIp)}
                className="px-1.5 py-0.5 rounded border hairline hover:bg-white/[.05] text-zinc-300"
                title={t('form.preset_ip_tooltip')}
              >
                {t('form.preset_ip', { ip: primaryIp })}
              </button>
            )}
          </div>
          <p className="text-[11px] text-zinc-500 mt-1.5">{t('form.help_target')}</p>
        </div>
        <div>
          <label className="text-[12px] text-zinc-400 block mb-1">{t('form.field_cron')}</label>
          <input
            value={cronExpr}
            onChange={(e) => setCronExpr(e.target.value)}
            className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
          />
          <div className="mt-1.5 flex flex-wrap gap-1">
            {cronPresets.map((p) => (
              <button
                key={p.expr}
                type="button"
                onClick={() => setCronExpr(p.expr)}
                title={p.hint}
                className="text-[11px] px-1.5 py-0.5 rounded border hairline hover:bg-white/[.05] text-zinc-300"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <div>
            <label className="text-[12px] text-zinc-400 block mb-1">{t('form.field_timeout')}</label>
            <input
              type="number"
              min={1}
              max={60}
              value={timeoutSec}
              onChange={(e) => setTimeoutSec(e.target.value)}
              className="w-24 font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5"
            />
          </div>
          <label className="flex items-center gap-2 text-[12.5px] text-zinc-300 mt-5">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            {t('form.field_enabled')}
          </label>
        </div>
        {error && (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-2 text-[12px] text-rose-200">
            {error}
          </div>
        )}
        <div className="flex items-center justify-end gap-2 pt-1">
          <Btn variant="ghost" size="sm" disabled={busy} onClick={onClose}>
            {t('form.cancel')}
          </Btn>
          <Btn variant="primary" size="sm" disabled={busy} onClick={save}>
            {busy ? t('form.saving') : editing ? t('form.save') : t('form.create')}
          </Btn>
        </div>
      </div>
    </Modal>
  );
}
