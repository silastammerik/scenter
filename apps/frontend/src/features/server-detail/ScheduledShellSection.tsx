/**
 * Seção "Comandos agendados" do ServerDetail — gerencia tarefas shell
 * recorrentes (cron) pra um servidor. Inclui formulário de criação/edição
 * em modal e listagem com refresh leve a cada 30s.
 *
 * Vive como filho do `ServerTerminalTab` mas também pode ser reusada em
 * outras telas se precisar (ex.: bulk scheduling).
 */

import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ScheduledShellTaskDTO, ServerDTO } from '@repo/types';
import { api } from '@/lib/api';
import { Btn, Card } from '@/components/ui';
import { I } from '@/components/icons';
import { HelpLink } from '@/components/HelpLink';
import { Modal } from '@/components/Modal';
import { formatAge, useNowTick } from '@/hooks/useServers';

export function ScheduledShellSection({
  dto,
  draftCommand,
}: {
  dto: ServerDTO;
  draftCommand: string;
}) {
  const { t } = useTranslation('server', { keyPrefix: 'scheduled_shell' });
  const [items, setItems] = useState<ScheduledShellTaskDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ScheduledShellTaskDTO | null>(null);
  const now = useNowTick();

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await api.listScheduledShell(dto.id);
      setItems(r);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [dto.id]);

  useEffect(() => {
    void load();
    // Refresh leve a cada 30s pra capturar mudanças de status (lastOk)
    // sem interromper edição.
    const tk = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(tk);
  }, [load]);

  async function toggleEnabled(it: ScheduledShellTaskDTO) {
    try {
      const updated = await api.updateScheduledShell(dto.id, it.id, { enabled: !it.enabled });
      setItems((arr) => arr.map((x) => (x.id === updated.id ? updated : x)));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }
  async function runNow(it: ScheduledShellTaskDTO) {
    try {
      await api.runScheduledShellNow(dto.id, it.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }
  async function remove(it: ScheduledShellTaskDTO) {
    if (!window.confirm(t('confirm_delete', { name: it.name }))) return;
    try {
      await api.deleteScheduledShell(dto.id, it.id);
      setItems((arr) => arr.filter((x) => x.id !== it.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <>
      <Card className="overflow-hidden">
        <div className="px-4 h-11 border-b hairline flex items-center justify-between gap-2">
          <h2 className="text-[14px] font-medium flex items-center gap-2">
            {t('card_title')}
            <HelpLink anchor="agendado" />
          </h2>
          <Btn
            size="sm"
            variant="outline"
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            <I.Refresh size={11} /> {t('new_button')}
          </Btn>
        </div>
        {error && (
          <div className="m-4 rounded-md border border-rose-500/30 bg-rose-500/10 p-2 text-[12px] text-rose-200">
            {error}
          </div>
        )}
        {loading ? (
          <div className="px-4 py-6 text-[12.5px] text-zinc-500 font-mono">{t('loading')}</div>
        ) : items.length === 0 ? (
          <div className="px-4 py-6 text-[12.5px] text-zinc-500">{t('empty_state')}</div>
        ) : (
          <ul className="divide-y hairline">
            {items.map((it) => {
              const nextMs = new Date(it.nextRunAt).getTime();
              const lastMs = it.lastRunAt ? new Date(it.lastRunAt).getTime() : null;
              const dotClass = !it.enabled
                ? 'bg-zinc-500'
                : it.lastOk === false
                  ? 'bg-rose-400'
                  : it.lastOk === true
                    ? 'bg-emerald-400'
                    : 'bg-amber-400';
              return (
                <li key={it.id} className="px-4 py-3 flex items-start gap-3">
                  <span className={`mt-1.5 inline-block w-2 h-2 rounded-full ${dotClass}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[13px] text-zinc-100 font-medium">{it.name}</span>
                      <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-white/[.05] text-zinc-300 ring-1 ring-white/10">
                        {it.cronExpr}
                      </span>
                      {!it.enabled && (
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-zinc-700/60 text-zinc-300 ring-1 ring-zinc-600/40">
                          {t('paused_badge')}
                        </span>
                      )}
                      <span className="text-[11px] font-mono text-zinc-500">
                        {t('timeout_chip', { seconds: it.timeoutSec })}
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-[12px] text-zinc-300 truncate">
                      $ {it.command}
                    </div>
                    <div className="mt-1 text-[11px] font-mono text-zinc-500 flex flex-wrap gap-x-3">
                      <span>
                        {t('next_label')}{' '}
                        <span className="text-zinc-300">
                          {it.enabled ? t('next_in', { age: formatAge(nextMs, now) }) : '—'}
                        </span>
                      </span>
                      {lastMs && (
                        <span>
                          {t('last_label')}{' '}
                          <span className="text-zinc-300">{t('last_ago', { age: formatAge(lastMs, now) })}</span>
                          {it.lastOk === true && (
                            <span className="text-emerald-300 ml-1">{t('last_ok_suffix')}</span>
                          )}
                          {it.lastOk === false && (
                            <span className="text-rose-300 ml-1">{t('last_fail_suffix')}</span>
                          )}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Btn size="sm" variant="ghost" onClick={() => void runNow(it)}>
                      {t('btn_execute')}
                    </Btn>
                    <Btn size="sm" variant="ghost" onClick={() => void toggleEnabled(it)}>
                      {it.enabled ? t('btn_pause') : t('btn_activate')}
                    </Btn>
                    <Btn
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setEditing(it);
                        setFormOpen(true);
                      }}
                    >
                      {t('btn_edit')}
                    </Btn>
                    <Btn size="sm" variant="ghost" onClick={() => void remove(it)}>
                      <I.X size={11} />
                    </Btn>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {formOpen && (
        <ScheduledShellForm
          dto={dto}
          editing={editing}
          draftCommand={draftCommand}
          onClose={() => setFormOpen(false)}
          onSaved={(saved) => {
            setFormOpen(false);
            setItems((arr) => {
              const idx = arr.findIndex((x) => x.id === saved.id);
              if (idx === -1) return [saved, ...arr];
              const next = arr.slice();
              next[idx] = saved;
              return next;
            });
          }}
        />
      )}
    </>
  );
}

function ScheduledShellForm({
  dto,
  editing,
  draftCommand,
  onClose,
  onSaved,
}: {
  dto: ServerDTO;
  editing: ScheduledShellTaskDTO | null;
  draftCommand: string;
  onClose: () => void;
  onSaved: (s: ScheduledShellTaskDTO) => void;
}) {
  const { t } = useTranslation('server', { keyPrefix: 'scheduled_shell' });
  const { t: tProbes } = useTranslation('server', { keyPrefix: 'probes_tab' });
  const cronPresets: Array<{ label: string; expr: string; hint: string }> = [
    { label: tProbes('cron_presets.every_5min'), expr: '*/5 * * * *', hint: tProbes('cron_presets.every_5min_hint') },
    { label: tProbes('cron_presets.every_15min'), expr: '*/15 * * * *', hint: tProbes('cron_presets.every_15min_hint') },
    { label: tProbes('cron_presets.every_hour'), expr: '0 * * * *', hint: tProbes('cron_presets.every_hour_hint') },
    { label: tProbes('cron_presets.daily_03utc'), expr: '0 3 * * *', hint: tProbes('cron_presets.daily_03utc_hint') },
    { label: tProbes('cron_presets.daily_06utc'), expr: '0 6 * * *', hint: tProbes('cron_presets.daily_06utc_hint') },
    { label: tProbes('cron_presets.weekly_sun_04utc'), expr: '0 4 * * 0', hint: tProbes('cron_presets.weekly_sun_04utc_hint') },
  ];
  const [name, setName] = useState(editing?.name ?? '');
  const [command, setCommand] = useState(editing?.command ?? draftCommand ?? '');
  const [cronExpr, setCronExpr] = useState(editing?.cronExpr ?? '*/15 * * * *');
  const [timeoutSec, setTimeoutSec] = useState<string>(String(editing?.timeoutSec ?? 300));
  const [enabled, setEnabled] = useState(editing?.enabled ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setError(null);
    if (!name.trim()) {
      setError(t('form.errors.name_required'));
      return;
    }
    if (!command.trim()) {
      setError(t('form.errors.command_required'));
      return;
    }
    const tn = Number(timeoutSec);
    if (!Number.isFinite(tn) || tn < 1 || tn > 7200) {
      setError(t('form.errors.timeout_range'));
      return;
    }
    setBusy(true);
    try {
      const payload = {
        name: name.trim(),
        command: command,
        cronExpr: cronExpr.trim(),
        timeoutSec: Math.round(tn),
        enabled,
      };
      const saved = editing
        ? await api.updateScheduledShell(dto.id, editing.id, payload)
        : await api.createScheduledShell(dto.id, payload);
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
            placeholder={t('form.field_name_placeholder')}
            className="w-full rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
          />
        </div>
        <div>
          <label className="text-[12px] text-zinc-400 block mb-1">{t('form.field_command')}</label>
          <textarea
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            spellCheck={false}
            placeholder={t('form.field_command_placeholder')}
            className="w-full min-h-[80px] max-h-[200px] rounded-md border hairline bg-[#070709] text-zinc-100 font-mono text-[12.5px] p-2 outline-none focus:ring-1 focus:ring-amber-500/40"
          />
        </div>
        <div>
          <label className="text-[12px] text-zinc-400 block mb-1">
            {t('form.field_cron')} <span className="text-zinc-600">{t('form.field_cron_hint')}</span>
          </label>
          <input
            value={cronExpr}
            onChange={(e) => setCronExpr(e.target.value)}
            placeholder={t('form.field_cron_placeholder')}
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
              max={7200}
              value={timeoutSec}
              onChange={(e) => setTimeoutSec(e.target.value)}
              className="w-28 font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
          </div>
          <label className="flex items-center gap-2 text-[12.5px] text-zinc-300 mt-5">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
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
