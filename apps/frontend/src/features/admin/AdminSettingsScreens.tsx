// AdminSettingsScreens — telas administrativas reunidas.
//
// Todas as 7 telas de configuração system-wide do admin + helpers,
// extraídas de pages/Dashboard.tsx no slice #15. Sem mudança de
// comportamento, só reorganização modular.
//
// Telas exportadas:
//   • SystemSettingsScreen — limites globais e parâmetros de purge/sync
//   • BrandSettingsScreen — paleta, fonte, logo
//   • SmtpSettingsScreen — servidor de email transacional
//   • GoogleOAuthSettingsScreen — login social
//   • ProxySettingsScreen — outbound proxy pra probes
//   • ObjectStorageSettingsScreen — destino dos backups
//   • AISettingsScreen + AIChatPanel — provedor LLM
//
// Helpers internos:
//   • AI_PROVIDERS (constante com perfis Ollama / OpenAI / Anthropic / vLLM / Gemini)
//   • GoogleOAuthUrlsHelp (bloco de docs com URLs autorizadas)

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type {
  AIChatMessage,
  AIListModelsResult,
  AIProvider,
  AISettingsDTO,
  AISettingsUpdateInput,
  AITestResult,
  EmailProvider,
  ObjectStorageSettingsDTO,
  ObjectStorageSettingsUpdateInput,
  ObjectStorageTestResult,
  ProxySettingsDTO,
  ProxySettingsUpdateInput,
  ProxyTestResult,
  SmtpSecurity,
  SmtpSettingsDTO,
  SmtpSettingsUpdateInput,
  SystemSettingsDTO,
  SystemSettingsUpdateInput,
} from '@repo/types';
import { I } from '@/components/icons';
import { Btn, Card } from '@/components/ui';
import { Field } from '@/components/Field';
import { HelpLink } from '@/components/HelpLink';
import { api } from '@/lib/api';
import { fmtDateTime } from '@/lib/intl';
import { ACCENT_PRESETS, FONT_PRESETS, applyBrand } from '@/lib/preferences';

const AI_PROVIDERS: Array<{
  id: AIProvider;
  name: string;
  // 'none'     — provider local sem auth (Ollama)
  // 'required' — API key obrigatória (OpenAI, Anthropic)
  // 'optional' — key só se o servidor exigir (vLLM com --api-key)
  keyMode: 'none' | 'optional' | 'required';
  defaultBase: string;
  defaultModel: string;
}> = [
  {
    id: 'ollama',
    name: 'Ollama (local)',
    keyMode: 'none',
    defaultBase: 'http://localhost:11434',
    defaultModel: 'llama3.1',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    keyMode: 'required',
    defaultBase: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
  },
  {
    id: 'anthropic',
    name: 'Anthropic (Claude)',
    keyMode: 'required',
    defaultBase: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-haiku-4-5',
  },
  {
    id: 'vllm',
    name: 'vLLM (self-hosted)',
    keyMode: 'optional',
    defaultBase: 'http://localhost:8000/v1',
    defaultModel: '',
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    keyMode: 'required',
    defaultBase: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.0-flash',
  },
  {
    id: 'xai',
    name: 'xAI (Grok)',
    keyMode: 'required',
    defaultBase: 'https://api.x.ai/v1',
    defaultModel: 'grok-4.3',
  },
];



/**
 * Tela admin "Sistema" — política de retenção de atividades (purge
 * automático horário). Os valores aqui são teto pra todos os usuários;
 * cada user pode opcionalmente pedir limites menores na própria tela
 * "Configurações".
 */
export function SystemSettingsScreen() {
  const { t } = useTranslation('admin-settings');
  const [settings, setSettings] = useState<SystemSettingsDTO | null>(null);
  const [days, setDays] = useState('');
  const [maxRows, setMaxRows] = useState('');
  const [pingCron, setPingCron] = useState('');
  const [aiDescribe, setAiDescribe] = useState(false);
  const [savingAi, setSavingAi] = useState(false);
  const [inviteEnabled, setInviteEnabled] = useState(false);
  const [inviteSchedule, setInviteSchedule] = useState('');
  const [inviteRepeat, setInviteRepeat] = useState('');
  const [inviteMax, setInviteMax] = useState('');
  const [savingInvite, setSavingInvite] = useState(false);
  const [inviteHint, setInviteHint] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [purging, setPurging] = useState(false);
  const [reapplying, setReapplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [purgeResult, setPurgeResult] = useState<{
    removedByAge: number;
    removedByCount: number;
  } | null>(null);
  const [reapplyResult, setReapplyResult] = useState<{
    updated: number;
    skipped: number;
    total: number;
  } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const s = await api.getSystemSettings();
      setSettings(s);
      setDays(String(s.activityRetentionDays));
      setMaxRows(String(s.activityRetentionMaxRows));
      setPingCron(s.defaultPingCronExpr);
      setAiDescribe(s.roadmapAiDescribe);
      setInviteEnabled(s.deployInviteEnabled);
      setInviteSchedule(s.deployInviteScheduleDays);
      setInviteRepeat(String(s.deployInviteRepeatDays));
      setInviteMax(String(s.deployInviteMaxCount));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setSaving(true);
    setError(null);
    setHint(null);
    try {
      const patch: SystemSettingsUpdateInput = {
        activityRetentionDays: Number.parseInt(days, 10),
        activityRetentionMaxRows: Number.parseInt(maxRows, 10),
        defaultPingCronExpr: pingCron.trim(),
      };
      if (
        !Number.isFinite(patch.activityRetentionDays) ||
        !Number.isFinite(patch.activityRetentionMaxRows)
      ) {
        throw new Error(t('system.err_integers'));
      }
      if (!patch.defaultPingCronExpr) {
        throw new Error(t('system.err_cron_required'));
      }
      const s = await api.updateSystemSettings(patch);
      setSettings(s);
      setHint(t('common.config_saved'));
      setTimeout(() => setHint(null), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  // Toggle do roadmap salva sozinho ao clicar (independente do botão Salvar
  // dos outros campos) — é um feature-flag, não precisa de "Salvar" separado.
  const toggleAiDescribe = async (checked: boolean) => {
    setAiDescribe(checked);
    setSavingAi(true);
    setError(null);
    try {
      const s = await api.updateSystemSettings({ roadmapAiDescribe: checked });
      setSettings(s);
    } catch (err) {
      setAiDescribe(!checked); // rollback se falhar
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingAi(false);
    }
  };

  // Kill-switch do convite de deploy — salva na hora, igual ao do roadmap.
  const toggleInviteEnabled = async (checked: boolean) => {
    setInviteEnabled(checked);
    setSavingInvite(true);
    setError(null);
    try {
      const s = await api.updateSystemSettings({ deployInviteEnabled: checked });
      setSettings(s);
    } catch (err) {
      setInviteEnabled(!checked); // rollback se falhar
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingInvite(false);
    }
  };

  const saveInvite = async () => {
    setSavingInvite(true);
    setError(null);
    setInviteHint(null);
    try {
      const scheduleStr = inviteSchedule.trim();
      try {
        const arr = JSON.parse(scheduleStr);
        if (!Array.isArray(arr) || arr.some((n) => typeof n !== 'number' || !Number.isFinite(n) || n < 0)) {
          throw new Error();
        }
      } catch {
        throw new Error('agenda inválida — use um array JSON de dias, ex.: [1,3,7]');
      }
      const repeat = Number.parseInt(inviteRepeat, 10);
      const max = Number.parseInt(inviteMax, 10);
      if (!Number.isFinite(repeat) || !Number.isFinite(max)) {
        throw new Error('intervalo e teto precisam ser números inteiros');
      }
      const s = await api.updateSystemSettings({
        deployInviteScheduleDays: scheduleStr,
        deployInviteRepeatDays: repeat,
        deployInviteMaxCount: max,
      });
      setSettings(s);
      setInviteSchedule(s.deployInviteScheduleDays);
      setInviteRepeat(String(s.deployInviteRepeatDays));
      setInviteMax(String(s.deployInviteMaxCount));
      setInviteHint('configuração salva');
      setTimeout(() => setInviteHint(null), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingInvite(false);
    }
  };

  const purgeNow = async () => {
    if (!confirm(t('system.confirm_purge'))) {
      return;
    }
    setPurging(true);
    setError(null);
    setPurgeResult(null);
    try {
      const r = await api.purgeActivities();
      setPurgeResult(r);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPurging(false);
    }
  };

  const reapplyDefaults = async () => {
    if (
      !confirm(
        t('system.confirm_reapply'),
      )
    ) {
      return;
    }
    setReapplying(true);
    setError(null);
    setReapplyResult(null);
    try {
      const r = await api.reapplyDefaultProbes();
      setReapplyResult(r);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setReapplying(false);
    }
  };

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">{t('common.loading')}</div>;
  }

  return (
    <div className="p-5 max-w-3xl mx-auto w-full space-y-4">
      <div>
        <h1 className="text-[22px] font-medium tracking-tight">{t('system.title')}</h1>
        <p className="text-[13px] text-zinc-500 mt-0.5">
          {t('system.intro')}
        </p>
      </div>

      <Card className="p-5 space-y-4">
        <div>
          <h2 className="text-[15px] font-medium">{t('system.retention.title')}</h2>
          <p className="text-[12.5px] text-zinc-500 mt-1 leading-relaxed">
            <Trans
              t={t}
              i18nKey="system.retention.desc"
              components={{
                em: <em />,
              }}
            />
          </p>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
              {t('system.retention.keep_last')}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={3650}
                value={days}
                onChange={(e) => setDays(e.target.value)}
                className="w-24 h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent tabnum"
              />
              <span className="text-[12.5px] text-zinc-400">{t('system.retention.days')}</span>
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
              {t('system.retention.max_events')}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={100}
                max={1_000_000}
                step={100}
                value={maxRows}
                onChange={(e) => setMaxRows(e.target.value)}
                className="w-32 h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent tabnum"
              />
              <span className="text-[12.5px] text-zinc-400">{t('system.retention.rows')}</span>
            </div>
          </div>
        </div>

        {error && (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
            {error}
          </div>
        )}
        {purgeResult && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[12.5px] text-emerald-200 font-mono">
            {t('system.retention.purge_done', {
              byAge: purgeResult.removedByAge,
              byCount: purgeResult.removedByCount,
            })}
          </div>
        )}

        <div className="flex justify-between items-center pt-3 border-t hairline">
          <Btn variant="outline" size="md" onClick={() => void purgeNow()} disabled={purging || saving}>
            <I.Zap size={12} /> {purging ? t('system.retention.purging') : t('system.retention.purge_now')}
          </Btn>
          <div className="flex items-center gap-3">
            {hint && <span className="text-[12px] text-emerald-300 font-mono">✓ {hint}</span>}
            <Btn variant="primary" size="md" onClick={() => void save()} disabled={saving || purging}>
              {saving ? t('common.saving') : t('common.save')}
            </Btn>
          </div>
        </div>

        {settings?.updatedAt && (
          <div className="text-[11px] text-zinc-500 font-mono pt-2 border-t hairline">
            {settings.updatedBy ? (
              <Trans
                t={t}
                i18nKey="common.last_change_by"
                values={{ date: fmtDateTime(settings.updatedAt), by: settings.updatedBy }}
                components={{ b: <span className="text-zinc-300" /> }}
              />
            ) : (
              t('common.last_change', { date: fmtDateTime(settings.updatedAt) })
            )}
          </div>
        )}
      </Card>

      <Card className="p-5 space-y-4">
        <div>
          <h2 className="text-[15px] font-medium">{t('system.ping.title')}</h2>
          <p className="text-[12.5px] text-zinc-500 mt-1 leading-relaxed">
            <Trans
              t={t}
              i18nKey="system.ping.desc"
              components={{
                mono: <span className="font-mono text-zinc-300" />,
                strong: <strong />,
              }}
            />
          </p>
        </div>

        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
            {t('system.ping.cron_label')}
          </div>
          <input
            type="text"
            value={pingCron}
            onChange={(e) => setPingCron(e.target.value)}
            placeholder="* * * * *"
            className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent"
          />
          <div className="mt-1.5 flex flex-wrap gap-1">
            {[
              { label: t('system.ping.every_1_min'), expr: '* * * * *' },
              { label: t('system.ping.every_2_min'), expr: '*/2 * * * *' },
              { label: t('system.ping.every_5_min'), expr: '*/5 * * * *' },
              { label: t('system.ping.every_15_min'), expr: '*/15 * * * *' },
              { label: t('system.ping.every_hour'), expr: '0 * * * *' },
            ].map((p) => (
              <button
                key={p.expr}
                type="button"
                onClick={() => setPingCron(p.expr)}
                className={`text-[11px] px-1.5 py-0.5 rounded border hairline hover:bg-white/[.05] ${
                  pingCron === p.expr ? 'bg-white/[.07] text-zinc-100' : 'text-zinc-300'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <p className="text-[11.5px] text-zinc-500 mt-2">
            <Trans
              t={t}
              i18nKey="system.ping.warning"
              components={{
                warn: <span className="text-amber-300" />,
                mono: <span className="font-mono" />,
              }}
            />
          </p>
        </div>

        {reapplyResult && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[12.5px] text-emerald-200 font-mono">
            {t('system.ping.reapply_done', {
              updated: reapplyResult.updated,
              skipped: reapplyResult.skipped,
              total: reapplyResult.total,
            })}
          </div>
        )}

        <div className="flex justify-between items-center pt-3 border-t hairline">
          <Btn
            variant="outline"
            size="md"
            onClick={() => void reapplyDefaults()}
            disabled={reapplying || saving}
            title={t('system.ping.reapply_title')}
          >
            <I.Refresh size={12} /> {reapplying ? t('system.ping.reapplying') : t('system.ping.reapply')}
          </Btn>
        </div>
      </Card>

      <Card className="p-5 space-y-4">
        <div>
          <h2 className="text-[15px] font-medium">{t('system.roadmap.title')}</h2>
          <p className="text-[12.5px] text-zinc-500 mt-1 leading-relaxed">
            <Trans
              t={t}
              i18nKey="system.roadmap.desc"
              components={{
                strong: <strong />,
                mono: <span className="font-mono text-zinc-300" />,
              }}
            />
          </p>
        </div>
        <label className="flex items-center gap-2.5 cursor-pointer">
          <input
            type="checkbox"
            checked={aiDescribe}
            onChange={(e) => void toggleAiDescribe(e.target.checked)}
            disabled={savingAi}
            className="h-4 w-4 accent-[color:var(--accent)]"
          />
          <span className="text-[13px] text-zinc-200">
            {t('system.roadmap.toggle')}
          </span>
          {savingAi && <span className="text-[11px] text-zinc-500 font-mono">{t('common.saving_lower')}</span>}
        </label>
      </Card>

      <Card className="p-5 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-[15px] font-medium">Convite de deploy (CRM)</h2>
            <p className="text-[12.5px] text-zinc-500 mt-1 leading-relaxed">
              Enquanto um workspace não tiver nenhum servidor com o agente conectado, o sCenter
              convida o dono por e-mail a instalar o agente (grátis). Para sozinho quando o agente
              conecta ou quando o dono cancela pelo link do rodapé. Exige SMTP ativo em{' '}
              <span className="font-mono text-zinc-300">Admin → SMTP</span>. A chave liga/desliga é
              salva na hora.
            </p>
          </div>
          <label className="flex items-center gap-2 cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={inviteEnabled}
              onChange={(e) => void toggleInviteEnabled(e.target.checked)}
              disabled={savingInvite}
              className="h-4 w-4 accent-[color:var(--accent)]"
            />
            <span className="text-[12.5px] text-zinc-300">{inviteEnabled ? 'Ligado' : 'Desligado'}</span>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
              Agenda inicial (dias)
            </div>
            <input
              type="text"
              value={inviteSchedule}
              onChange={(e) => setInviteSchedule(e.target.value)}
              placeholder="[1,3,7]"
              className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent"
            />
            <p className="text-[11px] text-zinc-500 mt-1">offsets em dias desde o cadastro</p>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
              Depois, repetir a cada
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={0}
                max={3650}
                value={inviteRepeat}
                onChange={(e) => setInviteRepeat(e.target.value)}
                className="w-24 h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent tabnum"
              />
              <span className="text-[12.5px] text-zinc-400">dias</span>
            </div>
            <p className="text-[11px] text-zinc-500 mt-1">0 = não repetir</p>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
              Teto de convites
            </div>
            <input
              type="number"
              min={0}
              max={100}
              value={inviteMax}
              onChange={(e) => setInviteMax(e.target.value)}
              className="w-24 h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent tabnum"
            />
            <p className="text-[11px] text-zinc-500 mt-1">0 = ilimitado</p>
          </div>
        </div>

        <div className="flex justify-end items-center gap-3 pt-3 border-t hairline">
          {inviteHint && <span className="text-[12px] text-emerald-300 font-mono">✓ {inviteHint}</span>}
          <Btn variant="primary" size="md" onClick={() => void saveInvite()} disabled={savingInvite}>
            {savingInvite ? 'Salvando…' : 'Salvar'}
          </Btn>
        </div>
      </Card>
    </div>
  );
}


/**
 * Tela admin "Aparência" — branding global do sCenter. Define accent +
 * font usados no app E na landing. Usuários ainda podem
 * sobrescrever dark/light no settings deles (acessibilidade), mas a
 * cor de destaque e a fonte são uniformes no produto.
 */
export function BrandSettingsScreen() {
  const { t } = useTranslation('admin-settings');
  const [settings, setSettings] = useState<SystemSettingsDTO | null>(null);
  const [accent, setAccent] = useState('');
  const [font, setFont] = useState('');
  const [themeDefault, setThemeDefault] = useState<'dark' | 'light'>('dark');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const s = await api.getSystemSettings();
      setSettings(s);
      setAccent(s.brandAccent);
      setFont(s.brandFont);
      setThemeDefault(s.brandThemeDefault);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setSaving(true);
    setError(null);
    setHint(null);
    try {
      const s = await api.updateSystemSettings({
        brandAccent: accent,
        brandFont: font,
        brandThemeDefault: themeDefault,
      });
      setSettings(s);
      setHint(t('brand.saved'));
      // applyBrand aplica CSS vars + favicon + theme-color + atualiza
      // o cache local pra próxima visita não precisar refetch.
      applyBrand(s.brandAccent);
      try {
        localStorage.setItem(
          'scenter:brand:v1',
          JSON.stringify({ accent: s.brandAccent, at: Date.now() }),
        );
      } catch {
        /* ignore */
      }
      setTimeout(() => setHint(null), 4000);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">{t('common.loading')}</div>;
  }

  const fontNames = Object.keys(FONT_PRESETS);

  return (
    <div className="p-5 max-w-3xl mx-auto w-full space-y-4">
      <div>
        <h1 className="text-[22px] font-medium tracking-tight">{t('brand.title')}</h1>
        <p className="text-[13px] text-zinc-500 mt-0.5">
          <Trans
            t={t}
            i18nKey="brand.intro"
            components={{
              mono: <span className="font-mono text-zinc-300" />,
            }}
          />
        </p>
      </div>

      <Card className="p-5 space-y-5">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-2">
            {t('brand.default_theme')}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setThemeDefault('dark')}
              className={`flex-1 h-10 rounded-md border text-[13px] inline-flex items-center justify-center gap-2 transition-colors ${
                themeDefault === 'dark'
                  ? 'border-[color:var(--accent)]/50 bg-[color:var(--accent-soft)] text-zinc-100'
                  : 'hairline text-zinc-400 hover:bg-white/[.04]'
              }`}
            >
              <I.Moon size={14} /> {t('brand.dark')}
            </button>
            <button
              type="button"
              onClick={() => setThemeDefault('light')}
              className={`flex-1 h-10 rounded-md border text-[13px] inline-flex items-center justify-center gap-2 transition-colors ${
                themeDefault === 'light'
                  ? 'border-[color:var(--accent)]/50 bg-[color:var(--accent-soft)] text-zinc-100'
                  : 'hairline text-zinc-400 hover:bg-white/[.04]'
              }`}
            >
              <I.Sun size={14} /> {t('brand.light')}
            </button>
          </div>
        </div>

        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-2">
            {t('brand.accent')}
          </div>
          <div className="grid grid-cols-5 gap-2 mb-3">
            {ACCENT_PRESETS.map((a) => {
              const selected = accent === a.hex;
              return (
                <button
                  key={a.hex}
                  type="button"
                  onClick={() => setAccent(a.hex)}
                  className={`relative h-12 rounded-md border transition-transform ${
                    selected ? 'scale-[1.03] ring-2 ring-white/40' : 'hairline hover:scale-[1.02]'
                  }`}
                  style={{ background: a.hex }}
                  aria-label={a.name}
                  title={a.name}
                >
                  {selected && (
                    <span className="absolute inset-0 grid place-items-center text-zinc-50">
                      <I.Check size={16} stroke={2.4} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {/* Free-form hex input pra cores fora dos presets. */}
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-zinc-500">{t('brand.custom_hex')}</span>
            <input
              type="text"
              value={accent}
              onChange={(e) => setAccent(e.target.value)}
              maxLength={7}
              className="w-28 h-8 rounded-md border hairline bg-black/20 px-2 text-[12.5px] font-mono text-zinc-100 ring-accent"
              placeholder="#f97316"
            />
            <span
              className="w-8 h-8 rounded-md border hairline"
              style={{ background: /^#[0-9a-f]{6}$/i.test(accent) ? accent : '#777' }}
            />
          </div>
        </div>

        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-2">
            {t('brand.title_font')}
          </div>
          <div className="grid grid-cols-3 gap-2">
            {fontNames.map((name) => {
              const preset = FONT_PRESETS[name];
              const selected = font === name;
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => setFont(name)}
                  className={`rounded-md border p-3 text-left transition-colors ${
                    selected
                      ? 'border-[color:var(--accent)]/50 bg-[color:var(--accent-soft)]'
                      : 'hairline hover:bg-white/[.04]'
                  }`}
                >
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                    {name}
                  </div>
                  <div
                    className="text-[22px] mt-0.5 text-zinc-100"
                    style={{
                      fontFamily: preset?.stack ?? 'inherit',
                      fontWeight: preset?.weight ?? 'inherit',
                      letterSpacing: preset?.tracking ?? 'normal',
                    }}
                  >
                    sCenter
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {error && (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
            {error}
          </div>
        )}

        <div className="flex justify-between items-center pt-3 border-t hairline">
          <span className="text-[11.5px] text-zinc-500 font-mono">
            <Trans
              t={t}
              i18nKey="brand.applies_to"
              components={{
                b: <span className="text-zinc-300" />,
              }}
            />
          </span>
          <div className="flex items-center gap-3">
            {hint && <span className="text-[12px] text-emerald-300 font-mono">✓ {hint}</span>}
            <Btn variant="primary" size="md" onClick={() => void save()} disabled={saving}>
              {saving ? t('common.saving') : t('common.save')}
            </Btn>
          </div>
        </div>

        {settings?.updatedAt && (
          <div className="text-[11px] text-zinc-500 font-mono pt-2 border-t hairline">
            {settings.updatedBy ? (
              <Trans
                t={t}
                i18nKey="common.last_change_by"
                values={{ date: fmtDateTime(settings.updatedAt), by: settings.updatedBy }}
                components={{ b: <span className="text-zinc-300" /> }}
              />
            ) : (
              t('common.last_change', { date: fmtDateTime(settings.updatedAt) })
            )}
          </div>
        )}
      </Card>
    </div>
  );
}


/**
 * Tela admin "E-mail": escolhe por onde o sCenter envia emails (alertas,
 * convites, verificação de conta). Três provedores, um ativo por vez:
 * SMTP genérico, mail.baby (REST) e Amazon SES.
 *
 * Segredos (senha SMTP, API key, secret do SES) são write-only: o backend
 * nunca devolve o valor, só `has*: boolean`. Pra trocar é só redigitar.
 */
const EMAIL_PROVIDERS: EmailProvider[] = ['smtp', 'mailbaby', 'ses'];
const SMTP_SECURITY_PORT: Record<SmtpSecurity, number> = { starttls: 587, tls: 465, none: 25 };
const MAILBABY_DEFAULT_URL = 'https://api.mailbaby.net';
const EMAIL_INPUT =
  'w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] text-zinc-100 placeholder:text-zinc-600 ring-accent';
const EMAIL_LABEL = 'text-[11px] uppercase tracking-wider text-zinc-500 mb-1';

export function SmtpSettingsScreen() {
  const { t } = useTranslation('admin');
  const [settings, setSettings] = useState<SmtpSettingsDTO | null>(null);
  const [provider, setProvider] = useState<EmailProvider>('smtp');
  const [active, setActive] = useState(false);
  const [fromEmail, setFromEmail] = useState('');
  const [fromName, setFromName] = useState('');
  // SMTP
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState('587');
  const [smtpSecurity, setSmtpSecurity] = useState<SmtpSecurity>('starttls');
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPass, setSmtpPass] = useState('');
  // mail.baby
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  // Amazon SES
  const [sesRegion, setSesRegion] = useState('');
  const [sesAccessKeyId, setSesAccessKeyId] = useState('');
  const [sesSecret, setSesSecret] = useState('');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testTo, setTestTo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    latencyMs: number;
    messageId?: string | null;
    error?: string;
  } | null>(null);

  const apply = useCallback((s: SmtpSettingsDTO) => {
    setSettings(s);
    setProvider(s.provider);
    setActive(s.active);
    setFromEmail(s.fromEmail ?? '');
    setFromName(s.fromName ?? '');
    setSmtpHost(s.smtpHost ?? '');
    const security = s.smtpSecurity ?? 'starttls';
    setSmtpSecurity(security);
    setSmtpPort(String(s.smtpPort ?? SMTP_SECURITY_PORT[security]));
    setSmtpUser(s.smtpUser ?? '');
    setBaseUrl(s.baseUrl ?? MAILBABY_DEFAULT_URL);
    setSesRegion(s.sesRegion ?? '');
    setSesAccessKeyId(s.sesAccessKeyId ?? '');
    setSmtpPass('');
    setApiKey('');
    setSesSecret('');
  }, []);

  const load = useCallback(async () => {
    setError(null);
    try {
      apply(await api.getSmtpSettings());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [apply]);

  useEffect(() => {
    void load();
  }, [load]);

  // Trocar o modo de segurança sugere a porta padrão, sem atropelar uma
  // porta customizada que o admin já digitou.
  const changeSecurity = (next: SmtpSecurity) => {
    const current = Number(smtpPort);
    if (!smtpPort.trim() || Object.values(SMTP_SECURITY_PORT).includes(current)) {
      setSmtpPort(String(SMTP_SECURITY_PORT[next]));
    }
    setSmtpSecurity(next);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    setHint(null);
    try {
      const patch: SmtpSettingsUpdateInput = {
        provider,
        active,
        fromEmail: fromEmail.trim() || undefined,
        fromName: fromName.trim() || undefined,
      };
      if (provider === 'smtp') {
        patch.smtpHost = smtpHost.trim() || undefined;
        const port = Number(smtpPort);
        if (smtpPort.trim() && Number.isInteger(port)) patch.smtpPort = port;
        patch.smtpSecurity = smtpSecurity;
        patch.smtpUser = smtpUser.trim(); // '' limpa usuário e senha (relay sem login)
        if (smtpPass) patch.smtpPass = smtpPass;
      } else if (provider === 'mailbaby') {
        patch.baseUrl = baseUrl.trim() || undefined;
        if (apiKey.trim()) patch.apiKey = apiKey.trim();
      } else {
        patch.sesRegion = sesRegion.trim() || undefined;
        patch.sesAccessKeyId = sesAccessKeyId.trim() || undefined;
        if (sesSecret.trim()) patch.sesSecretAccessKey = sesSecret.trim();
      }
      apply(await api.updateSmtpSettings(patch));
      setHint(t('email.saved'));
      setTimeout(() => setHint(null), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const sendTest = async () => {
    if (!testTo.trim()) {
      setError(t('email.test.to_required'));
      return;
    }
    setTesting(true);
    setError(null);
    setTestResult(null);
    try {
      const r = await api.testSmtp({ toEmail: testTo.trim() });
      setTestResult(r);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">{t('email.loading')}</div>;
  }

  // O teste usa o que está SALVO no servidor, não o que está no formulário.
  const canTest = !!settings?.active && !!settings?.configured;
  const secretSet = (
    <span className="text-emerald-400 normal-case tracking-normal">{t('email.secret_set')}</span>
  );
  const secretPlaceholder = (has: boolean | undefined, empty: string) =>
    has ? `••••••••••••••• (${t('email.secret_keep')})` : empty;

  return (
    <div className="p-5 max-w-3xl mx-auto w-full space-y-4">
      <div>
        <h1 className="text-[22px] font-medium tracking-tight">{t('email.title')}</h1>
        <p className="text-[13px] text-zinc-500 mt-0.5">{t('email.subtitle')}</p>
      </div>

      <Card className="p-5 space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className={EMAIL_LABEL}>{t('email.provider')}</div>
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value as EmailProvider)}
              className={EMAIL_INPUT}
            >
              {EMAIL_PROVIDERS.map((p) => (
                <option key={p} value={p}>
                  {t(`email.providers.${p}`)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <div className={EMAIL_LABEL}>{t('email.status')}</div>
            <label className="flex items-center gap-2 h-9 px-2.5 rounded-md border hairline bg-black/20">
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
                className="accent-[color:var(--accent)]"
              />
              <span className="text-[13px] text-zinc-200">
                {active ? t('email.status_active') : t('email.status_inactive')}
              </span>
            </label>
          </div>
        </div>

        {provider === 'smtp' && (
          <>
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <div className={EMAIL_LABEL}>{t('email.smtp.host')}</div>
                <input
                  type="text"
                  value={smtpHost}
                  onChange={(e) => setSmtpHost(e.target.value)}
                  placeholder="smtp.example.com"
                  autoComplete="off"
                  className={`${EMAIL_INPUT} font-mono`}
                />
              </div>
              <div>
                <div className={EMAIL_LABEL}>{t('email.smtp.port')}</div>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={smtpPort}
                  onChange={(e) => setSmtpPort(e.target.value)}
                  className={`${EMAIL_INPUT} font-mono`}
                />
              </div>
            </div>
            <div>
              <div className={EMAIL_LABEL}>{t('email.smtp.security')}</div>
              <select
                value={smtpSecurity}
                onChange={(e) => changeSecurity(e.target.value as SmtpSecurity)}
                className={EMAIL_INPUT}
              >
                <option value="starttls">{t('email.smtp.security_starttls')}</option>
                <option value="tls">{t('email.smtp.security_tls')}</option>
                <option value="none">{t('email.smtp.security_none')}</option>
              </select>
              <div className="text-[11px] text-zinc-500 mt-1">
                {smtpSecurity === 'none' ? t('email.smtp.none_note') : t('email.smtp.cert_note')}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className={EMAIL_LABEL}>{t('email.smtp.user')}</div>
                <input
                  type="text"
                  value={smtpUser}
                  onChange={(e) => setSmtpUser(e.target.value)}
                  autoComplete="off"
                  className={`${EMAIL_INPUT} font-mono`}
                />
                <div className="text-[11px] text-zinc-500 mt-1">{t('email.smtp.user_hint')}</div>
              </div>
              <div>
                <div className={EMAIL_LABEL}>
                  {t('email.smtp.pass')} {settings?.hasSmtpPass && secretSet}
                </div>
                <input
                  type="password"
                  value={smtpPass}
                  onChange={(e) => setSmtpPass(e.target.value)}
                  placeholder={secretPlaceholder(settings?.hasSmtpPass, '')}
                  autoComplete="new-password"
                  className={`${EMAIL_INPUT} font-mono`}
                />
              </div>
            </div>
          </>
        )}

        {provider === 'mailbaby' && (
          <>
            <div>
              <div className={EMAIL_LABEL}>
                {t('email.mailbaby.api_key')} {settings?.hasApiKey && secretSet}
              </div>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={secretPlaceholder(
                  settings?.hasApiKey,
                  t('email.mailbaby.api_key_placeholder'),
                )}
                autoComplete="new-password"
                className={`${EMAIL_INPUT} font-mono`}
              />
            </div>
            <div>
              <div className={EMAIL_LABEL}>{t('email.mailbaby.base_url')}</div>
              <input
                type="text"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder={MAILBABY_DEFAULT_URL}
                className={`${EMAIL_INPUT} font-mono`}
              />
            </div>
          </>
        )}

        {provider === 'ses' && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className={EMAIL_LABEL}>{t('email.ses.region')}</div>
                <input
                  type="text"
                  value={sesRegion}
                  onChange={(e) => setSesRegion(e.target.value)}
                  placeholder="sa-east-1"
                  autoComplete="off"
                  className={`${EMAIL_INPUT} font-mono`}
                />
              </div>
              <div>
                <div className={EMAIL_LABEL}>{t('email.ses.access_key_id')}</div>
                <input
                  type="text"
                  value={sesAccessKeyId}
                  onChange={(e) => setSesAccessKeyId(e.target.value)}
                  placeholder="AKIA…"
                  autoComplete="off"
                  className={`${EMAIL_INPUT} font-mono`}
                />
              </div>
            </div>
            <div>
              <div className={EMAIL_LABEL}>
                {t('email.ses.secret_access_key')} {settings?.hasSesSecret && secretSet}
              </div>
              <input
                type="password"
                value={sesSecret}
                onChange={(e) => setSesSecret(e.target.value)}
                placeholder={secretPlaceholder(settings?.hasSesSecret, '')}
                autoComplete="new-password"
                className={`${EMAIL_INPUT} font-mono`}
              />
              <div className="text-[11px] text-zinc-500 mt-1">{t('email.ses.note')}</div>
            </div>
          </>
        )}

        <div className="text-[11px] text-zinc-500">{t('email.secret_note')}</div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className={EMAIL_LABEL}>{t('email.from_email')}</div>
            <input
              type="email"
              value={fromEmail}
              onChange={(e) => setFromEmail(e.target.value)}
              placeholder="noreply@example.com"
              className={`${EMAIL_INPUT} font-mono`}
            />
          </div>
          <div>
            <div className={EMAIL_LABEL}>{t('email.from_name')}</div>
            <input
              type="text"
              value={fromName}
              onChange={(e) => setFromName(e.target.value)}
              placeholder="sCenter"
              className={EMAIL_INPUT}
            />
          </div>
        </div>

        {error && (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
            {error}
          </div>
        )}

        <div className="flex justify-end items-center gap-3 pt-3 border-t hairline">
          {hint && <span className="text-[12px] text-emerald-300 font-mono">✓ {hint}</span>}
          <Btn variant="primary" size="md" onClick={() => void save()} disabled={saving}>
            {saving ? t('email.saving') : t('email.save')}
          </Btn>
        </div>
      </Card>

      {/* Teste de envio */}
      <Card className="p-5 space-y-3">
        <div className="flex items-baseline justify-between">
          <h2 className="text-[15px] font-medium">{t('email.test.title')}</h2>
          <span className="text-[11.5px] text-zinc-500">{t('email.test.hint')}</span>
        </div>
        <div className="flex gap-2">
          <input
            type="email"
            value={testTo}
            onChange={(e) => setTestTo(e.target.value)}
            placeholder={t('email.test.placeholder')}
            className={`flex-1 ${EMAIL_INPUT} font-mono`}
          />
          <Btn
            variant="outline"
            size="md"
            onClick={() => void sendTest()}
            disabled={testing || !canTest}
          >
            <I.Zap size={12} /> {testing ? t('email.test.sending') : t('email.test.send')}
          </Btn>
        </div>
        {!canTest && (
          <div className="text-[11.5px] text-zinc-500">{t('email.test.needs_setup')}</div>
        )}
        {testResult && (
          <div
            className={`rounded-md border px-3 py-2 text-[12.5px] font-mono ${
              testResult.ok
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
            }`}
          >
            {testResult.ok ? (
              <>
                ✓ {t('email.test.ok', { ms: testResult.latencyMs })}
                {testResult.messageId && (
                  <>
                    {' '}· id <span className="text-emerald-100">{testResult.messageId}</span>
                  </>
                )}
              </>
            ) : (
              <>✗ {t('email.test.failed', { error: testResult.error ?? '' })}</>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}


/**
 * Mostra ao admin exatamente o que preencher no Google Cloud Console na
 * tela "Criar ID do cliente do OAuth". Lista origens JS (derivadas do
 * `window.location.origin` atual + URLs prod conhecidas) e explica que
 * o campo "URIs de redirecionamento" fica vazio — o fluxo GIS devolve
 * o ID token via callback no front, sem redirect.
 */
function GoogleOAuthUrlsHelp() {
  const { t } = useTranslation('admin-settings');
  const [copied, setCopied] = useState<string | null>(null);
  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';

  // Origem atual (o domínio da instalação) + dev local. Dedup mantendo ordem.
  const candidates = [currentOrigin, 'http://localhost:5173'].filter(Boolean);
  const origins = Array.from(new Set(candidates));

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      // Browser bloqueou clipboard — ignora, user pode selecionar manual.
    }
  };

  return (
    <Card className="p-5 space-y-4">
      <div>
        <div className="text-[13px] font-medium text-zinc-100">
          {t('google.help.title')}
        </div>
        <div className="text-[12px] text-zinc-500 mt-0.5">
          <Trans
            t={t}
            i18nKey="google.help.where"
            components={{
              em: <em />,
              strong: <strong />,
            }}
          />
        </div>
      </div>

      <div>
        <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-2">
          {t('google.help.js_origins')}
        </div>
        <div className="space-y-1.5">
          {origins.map((origin) => (
            <div
              key={origin}
              className="flex items-center justify-between gap-2 rounded-md border hairline bg-black/20 px-2.5 py-1.5"
            >
              <code className="text-[12.5px] font-mono text-zinc-200 truncate">{origin}</code>
              <button
                type="button"
                onClick={() => copy(origin)}
                className="text-[11px] text-zinc-400 hover:text-zinc-100 font-mono shrink-0"
              >
                {copied === origin ? t('google.help.copied') : t('google.help.copy')}
              </button>
            </div>
          ))}
        </div>
        <div className="text-[11px] text-zinc-500 mt-2">
          {t('google.help.js_origins_hint', { origin: currentOrigin || '—' })}
        </div>
      </div>

      <div>
        <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-2">
          {t('google.help.redirect_uris')}
        </div>
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-200 font-mono">
          {t('google.help.redirect_hint')}
        </div>
      </div>
    </Card>
  );
}


/**
 * Tela admin pra configurar o "Sign in with Google" (GIS). Singleton
 * salvo em GoogleOAuthSettings no banco. O `clientId` NÃO é segredo —
 * vai pro HTML do front via /api/auth/google/config. Sem `clientSecret`
 * porque o fluxo GIS verifica o ID token só com o client_id como audience.
 */
export function GoogleOAuthSettingsScreen() {
  const { t } = useTranslation('admin-settings');
  const [clientId, setClientId] = useState('');
  const [active, setActive] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [updatedBy, setUpdatedBy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const s = await api.adminGetGoogleOAuth();
      setClientId(s.clientId ?? '');
      setActive(s.active);
      setUpdatedAt(s.updatedAt);
      setUpdatedBy(s.updatedBy);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setSaving(true);
    setError(null);
    setHint(null);
    try {
      const s = await api.adminUpdateGoogleOAuth({
        clientId: clientId.trim(),
        active,
      });
      setClientId(s.clientId ?? '');
      setActive(s.active);
      setUpdatedAt(s.updatedAt);
      setUpdatedBy(s.updatedBy);
      setHint(t('common.config_saved'));
      setTimeout(() => setHint(null), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">{t('common.loading')}</div>;
  }

  return (
    <div className="p-5 max-w-3xl mx-auto w-full space-y-4">
      <div>
        <h1 className="text-[22px] font-medium tracking-tight">{t('google.title')}</h1>
        <p className="text-[13px] text-zinc-500 mt-0.5">
          <Trans
            t={t}
            i18nKey="google.intro"
            components={{
              a: <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener noreferrer" className="text-[color:var(--accent)] hover:underline" />,
              code: <code className="text-zinc-300" />,
            }}
          />
        </p>
      </div>

      <GoogleOAuthUrlsHelp />

      <Card className="p-5 space-y-4">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">{t('common.status')}</div>
          <label className="flex items-center gap-2 h-9 px-2.5 rounded-md border hairline bg-black/20">
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="accent-[color:var(--accent)]"
            />
            <span className="text-[13px] text-zinc-200">
              {active ? t('google.active') : t('google.inactive')}
            </span>
          </label>
        </div>

        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
            OAuth Client ID
          </div>
          <input
            type="text"
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            placeholder="123456789-abc...xyz.apps.googleusercontent.com"
            className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 placeholder:text-zinc-600 ring-accent"
          />
          <div className="text-[11px] text-zinc-500 mt-1">
            {t('google.client_id_hint')}
          </div>
        </div>

        {(updatedAt || updatedBy) && (
          <div className="text-[11px] text-zinc-500 font-mono">
            {updatedBy
              ? t('google.updated_by', {
                  date: updatedAt ? fmtDateTime(updatedAt) : '—',
                  by: updatedBy,
                })
              : t('google.updated', { date: updatedAt ? fmtDateTime(updatedAt) : '—' })}
          </div>
        )}

        {error && (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
            {error}
          </div>
        )}
        {hint && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[12.5px] text-emerald-200 font-mono">
            {hint}
          </div>
        )}

        <div className="flex justify-end">
          <Btn variant="primary" onClick={save} disabled={saving}>
            {saving ? t('common.saving_lower') : t('common.save_lower')}
          </Btn>
        </div>
      </Card>
    </div>
  );
}


/**
 * Configuração de proxy outbound (HTTP ou SOCKS5). Usado pra fazer probes
 * externos — confirmar se um servidor responde "de fora", sem depender
 * do nosso IP de saída direto.
 *
 * Provider default = webshare. O usuário pega:
 *   • host (ex.: p.webshare.io)
 *   • port (ex.: 80 pra HTTP, 1080 pra SOCKS5)
 *   • username + password gerados pelo webshare
 *
 * Senha tratada como secret: response masca via `hasPassword: boolean`.
 * Pra trocar, o user redigita; pra limpar, manda string vazia.
 */
export function ProxySettingsScreen() {
  const { t } = useTranslation('admin-settings');
  const [settings, setSettings] = useState<ProxySettingsDTO | null>(null);
  const [protocol, setProtocol] = useState<'http' | 'socks5'>('http');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [active, setActive] = useState(false);
  const [provider, setProvider] = useState('webshare');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<ProxyTestResult | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const s = await api.getProxySettings();
      setSettings(s);
      setProtocol(s.protocol);
      setHost(s.host ?? '');
      setPort(s.port ? String(s.port) : '');
      setUsername(s.username ?? '');
      setActive(s.active);
      setProvider(s.provider);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setSaving(true);
    setError(null);
    setHint(null);
    try {
      const patch: ProxySettingsUpdateInput = {
        protocol,
        host: host.trim() || null,
        port: port.trim() ? Number.parseInt(port.trim(), 10) : null,
        username: username.trim() || null,
        active,
        provider: provider.trim() || 'webshare',
      };
      // Password: só envia se o user digitou algo (manter o existente quando
      // input está vazio). Pra limpar, o usuário tem o botão dedicado.
      if (password) patch.password = password;
      const s = await api.updateProxySettings(patch);
      setSettings(s);
      setPassword('');
      setHint(t('common.config_saved'));
      setTimeout(() => setHint(null), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const clearPassword = async () => {
    if (!window.confirm(t('proxy.confirm_clear_password'))) return;
    try {
      const s = await api.updateProxySettings({ password: '' });
      setSettings(s);
      setHint(t('proxy.password_cleared'));
      setTimeout(() => setHint(null), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const runTest = async () => {
    setTesting(true);
    setError(null);
    setTestResult(null);
    try {
      // Testa com os valores ATUAIS do form (override). Assim o user pode
      // validar antes de salvar — evita ciclo "salvo errado → teste falha →
      // edita → salva → teste de novo".
      const ovHost = host.trim();
      const ovPort = port.trim() ? Number.parseInt(port.trim(), 10) : NaN;
      if (!ovHost || !Number.isFinite(ovPort)) {
        setError(t('proxy.err_host_port'));
        setTesting(false);
        return;
      }
      const r = await api.testProxy({
        override: {
          protocol,
          host: ovHost,
          port: ovPort,
          username: username.trim() || null,
          // Se digitou senha nova, usa ela. Senão, omite (backend usa a
          // gravada nesse caso via undefined). Mas com override sempre
          // passamos algo — então enviamos null se não houver password
          // nova. (Workaround: pra usar a gravada com host/port novos
          // antes de salvar, salve primeiro.)
          password: password || null,
        },
      });
      setTestResult(r);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">{t('common.loading')}</div>;
  }

  return (
    <div className="p-5 max-w-3xl mx-auto w-full space-y-4">
      <div>
        <h1 className="text-[22px] font-medium tracking-tight flex items-center gap-2">
          {t('proxy.title')} <HelpLink anchor="proxy" />
        </h1>
        <p className="text-[13px] text-zinc-500 mt-0.5">
          <Trans
            t={t}
            i18nKey="proxy.intro"
            components={{
              mono: <span className="font-mono text-zinc-300" />,
              a: <a href="https://www.webshare.io/" target="_blank" rel="noopener noreferrer" className="text-[color:var(--accent)] hover:underline" />,
            }}
          />
        </p>
      </div>

      <Card className="p-5 space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
              {t('proxy.protocol')}
            </div>
            <select
              value={protocol}
              onChange={(e) => setProtocol(e.target.value as 'http' | 'socks5')}
              className="w-full rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            >
              <option value="http">HTTP (CONNECT)</option>
              <option value="socks5">SOCKS5</option>
            </select>
            <div className="text-[11px] text-zinc-500 mt-1 leading-relaxed">
              <Trans
                t={t}
                i18nKey="proxy.protocol_hint"
                components={{
                  b: <span className="text-zinc-300" />,
                }}
              />
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
              {t('common.provider_tag')}
            </div>
            <input
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              placeholder="webshare"
              className="w-full rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
            <div className="text-[11px] text-zinc-500 mt-1">
              {t('proxy.provider_tag_hint')}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <div className="col-span-2">
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">{t('proxy.host')}</div>
            <input
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder={protocol === 'socks5' ? 'p.webshare.io' : 'p.webshare.io'}
              className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">{t('proxy.port')}</div>
            <input
              value={port}
              onChange={(e) => setPort(e.target.value)}
              placeholder={protocol === 'socks5' ? '1080' : '80'}
              className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">{t('proxy.username')}</div>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={t('proxy.username_placeholder')}
              className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1 flex items-center justify-between">
              <span>{t('proxy.password')}</span>
              {settings?.hasPassword && (
                <span className="text-emerald-400 normal-case tracking-normal text-[11.5px]">
                  {t('proxy.password_saved')}
                </span>
              )}
            </div>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={settings?.hasPassword ? t('common.type_to_change') : t('proxy.password_placeholder')}
              autoComplete="new-password"
              className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
            {settings?.hasPassword && (
              <button
                type="button"
                onClick={() => void clearPassword()}
                className="text-[11px] text-rose-300 hover:text-rose-200 mt-1"
              >
                {t('proxy.clear_password')}
              </button>
            )}
          </div>
        </div>

        <label className="flex items-center gap-2 text-[13px] text-zinc-200 pt-2">
          <input
            type="checkbox"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
          />
          <span>
            <span className="text-zinc-100">{t('proxy.active')}</span>
            <span className="text-zinc-500 ml-2">
              {t('proxy.active_hint')}
            </span>
          </span>
        </label>

        {error && (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-2 text-[12px] text-rose-200">
            {error}
          </div>
        )}
        {hint && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-2 text-[12px] text-emerald-200">
            {hint}
          </div>
        )}
        <div className="flex items-center justify-end gap-2 pt-2 border-t hairline">
          <Btn variant="outline" size="sm" disabled={testing || saving} onClick={() => void runTest()}>
            {testing ? t('common.testing') : t('common.test_connection')}
          </Btn>
          <Btn variant="primary" size="sm" disabled={saving} onClick={() => void save()}>
            {saving ? t('common.saving') : t('common.save_config')}
          </Btn>
        </div>
      </Card>

      {testResult && (
        <Card
          className={`p-4 border ${
            testResult.ok
              ? 'border-emerald-500/30 bg-emerald-500/5'
              : 'border-rose-500/30 bg-rose-500/5'
          }`}
        >
          <div className="text-[13px] font-medium mb-2 flex items-center gap-2">
            <span
              className={`inline-block w-2 h-2 rounded-full ${
                testResult.ok ? 'bg-emerald-400' : 'bg-rose-400'
              }`}
            />
            {testResult.ok ? t('proxy.ok') : t('proxy.failed')}
          </div>
          <dl className="grid grid-cols-[140px_1fr] gap-y-1 text-[12.5px] font-mono">
            <dt className="text-zinc-500">{t('common.latency')}</dt>
            <dd className="text-zinc-200">
              {testResult.latencyMs != null ? `${testResult.latencyMs} ms` : '—'}
            </dd>
            <dt className="text-zinc-500">{t('proxy.http_status')}</dt>
            <dd className="text-zinc-200">{testResult.status ?? '—'}</dd>
            <dt className="text-zinc-500">{t('proxy.seen_ip')}</dt>
            <dd className="text-zinc-200">
              {testResult.observedRemoteIp ?? <span className="text-zinc-500">—</span>}
            </dd>
            {testResult.error && (
              <>
                <dt className="text-zinc-500">{t('common.error')}</dt>
                <dd className="text-rose-200">{testResult.error}</dd>
              </>
            )}
          </dl>
          {testResult.observedRemoteIp && (
            <div className="text-[11.5px] text-zinc-500 mt-2 pt-2 border-t hairline">
              {t('proxy.seen_ip_hint')}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}


/**
 * Configuração S3-compatível pra Object Storage. Default Magalu Cloud
 * (br-ne1.magaluobjects.com / region br-ne1 / path-style), mas aceita
 * qualquer provedor S3-compat — só trocar endpoint/region/provider tag.
 *
 * Secret tratado como secret: response masca via `hasSecret: boolean`.
 * Pra trocar redigita, pra limpar usa o botão dedicado.
 */
export function ObjectStorageSettingsScreen() {
  const { t } = useTranslation('admin-settings');
  const [settings, setSettings] = useState<ObjectStorageSettingsDTO | null>(null);
  const [provider, setProvider] = useState('magalu-cloud');
  const [endpoint, setEndpoint] = useState('');
  const [region, setRegion] = useState('');
  const [accessKey, setAccessKey] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [defaultBucket, setDefaultBucket] = useState('');
  const [ticketsBucket, setTicketsBucket] = useState('');
  const [backupsBucket, setBackupsBucket] = useState('');
  const [pathStyle, setPathStyle] = useState(true);
  const [active, setActive] = useState(false);
  // Buckets criados via botão nesta sessão — somam ao que o teste descobriu
  // pra alimentar os datalists de seleção.
  const [createdBuckets, setCreatedBuckets] = useState<string[]>([]);
  const [newBucket, setNewBucket] = useState('');
  const [creatingBucket, setCreatingBucket] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<ObjectStorageTestResult | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const s = await api.getObjectStorageSettings();
      setSettings(s);
      setProvider(s.provider);
      setEndpoint(s.endpoint ?? '');
      setRegion(s.region ?? '');
      setAccessKey(s.accessKey ?? '');
      setDefaultBucket(s.defaultBucket ?? '');
      setTicketsBucket(s.ticketsBucket ?? '');
      setBackupsBucket(s.backupsBucket ?? '');
      setPathStyle(s.pathStyle);
      setActive(s.active);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const presetMagaluNE = () => {
    setProvider('magalu-cloud');
    setEndpoint('https://br-ne1.magaluobjects.com');
    setRegion('br-ne1');
    setPathStyle(true);
  };
  const presetMagaluSE = () => {
    setProvider('magalu-cloud');
    setEndpoint('https://br-se1.magaluobjects.com');
    setRegion('br-se1');
    setPathStyle(true);
  };
  const presetAws = () => {
    setProvider('aws');
    setEndpoint('https://s3.us-east-1.amazonaws.com');
    setRegion('us-east-1');
    setPathStyle(false);
  };
  const presetB2 = () => {
    setProvider('backblaze-b2');
    setEndpoint('https://s3.us-west-002.backblazeb2.com');
    setRegion('us-west-002');
    setPathStyle(true);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    setHint(null);
    try {
      const patch: ObjectStorageSettingsUpdateInput = {
        provider: provider.trim() || 'magalu-cloud',
        endpoint: endpoint.trim() || null,
        region: region.trim() || null,
        accessKey: accessKey.trim() || null,
        defaultBucket: defaultBucket.trim() || null,
        ticketsBucket: ticketsBucket.trim() || null,
        backupsBucket: backupsBucket.trim() || null,
        pathStyle,
        active,
      };
      if (secretKey) patch.secretKey = secretKey;
      const s = await api.updateObjectStorageSettings(patch);
      setSettings(s);
      setSecretKey('');
      setHint(t('common.config_saved'));
      setTimeout(() => setHint(null), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const createBucket = async () => {
    const name = newBucket.trim();
    if (!name) return;
    setCreatingBucket(true);
    setError(null);
    setHint(null);
    try {
      const r = await api.createObjectStorageBucket(name);
      if (!r.ok) {
        setError(r.error ?? t('storage.err_create_bucket'));
        return;
      }
      setCreatedBuckets((prev) => (prev.includes(name) ? prev : [...prev, name]));
      setNewBucket('');
      setHint(t(r.created ? 'storage.bucket_created' : 'storage.bucket_existed', { name }));
      setTimeout(() => setHint(null), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingBucket(false);
    }
  };

  const clearSecret = async () => {
    if (!window.confirm(t('storage.confirm_clear_secret'))) return;
    try {
      const s = await api.updateObjectStorageSettings({ secretKey: '' });
      setSettings(s);
      setHint(t('storage.secret_cleared'));
      setTimeout(() => setHint(null), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const runTest = async () => {
    setTesting(true);
    setError(null);
    setTestResult(null);
    try {
      const ovEndpoint = endpoint.trim();
      const ovRegion = region.trim() || 'auto';
      const ovAccess = accessKey.trim();
      if (!ovEndpoint || !ovAccess) {
        setError(t('storage.err_endpoint_key'));
        setTesting(false);
        return;
      }
      const r = await api.testObjectStorage({
        override: {
          endpoint: ovEndpoint,
          region: ovRegion,
          accessKey: ovAccess,
          // Secret: usa a do form se preenchida; senão mescla com a gravada
          // no backend (passando null força o merge).
          secretKey: secretKey || null,
          pathStyle,
        },
      });
      setTestResult(r);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">{t('common.loading')}</div>;
  }

  return (
    <div className="p-5 max-w-3xl mx-auto w-full space-y-4">
      <div>
        <h1 className="text-[22px] font-medium tracking-tight">Object Storage</h1>
        <p className="text-[13px] text-zinc-500 mt-0.5">
          <Trans
            t={t}
            i18nKey="storage.intro"
            components={{
              a: <a href="https://www.magalu.cloud/produtos/object-storage" target="_blank" rel="noopener noreferrer" className="text-[color:var(--accent)] hover:underline" />,
            }}
          />
        </p>
      </div>

      <Card className="p-5 space-y-4">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[11.5px] text-zinc-500 font-mono">{t('storage.presets')}</span>
          <button
            type="button"
            onClick={presetMagaluNE}
            className="text-[11.5px] px-2 py-0.5 rounded border hairline hover:bg-white/[.05] text-zinc-200"
            title={t('storage.preset_ne_title')}
          >
            {t('storage.preset_ne')}
          </button>
          <button
            type="button"
            onClick={presetMagaluSE}
            className="text-[11.5px] px-2 py-0.5 rounded border hairline hover:bg-white/[.05] text-zinc-200"
            title={t('storage.preset_se_title')}
          >
            {t('storage.preset_se')}
          </button>
          <button
            type="button"
            onClick={presetAws}
            className="text-[11.5px] px-2 py-0.5 rounded border hairline hover:bg-white/[.05] text-zinc-200"
          >
            AWS S3 (us-east-1)
          </button>
          <button
            type="button"
            onClick={presetB2}
            className="text-[11.5px] px-2 py-0.5 rounded border hairline hover:bg-white/[.05] text-zinc-200"
          >
            Backblaze B2
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
              {t('common.provider_tag')}
            </div>
            <input
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              placeholder="magalu-cloud"
              className="w-full rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
            <div className="text-[11px] text-zinc-500 mt-1">{t('storage.provider_tag_hint')}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">{t('storage.region')}</div>
            <input
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              placeholder="br-ne1"
              className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
          </div>
        </div>

        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">Endpoint</div>
          <input
            value={endpoint}
            onChange={(e) => setEndpoint(e.target.value)}
            placeholder="https://br-ne1.magaluobjects.com"
            className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
              Access Key
            </div>
            <input
              value={accessKey}
              onChange={(e) => setAccessKey(e.target.value)}
              placeholder="AKIA…"
              className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1 flex items-center justify-between">
              <span>Secret Key</span>
              {settings?.hasSecret && (
                <span className="text-emerald-400 normal-case tracking-normal text-[11.5px]">
                  {t('storage.secret_saved')}
                </span>
              )}
            </div>
            <input
              type="password"
              value={secretKey}
              onChange={(e) => setSecretKey(e.target.value)}
              placeholder={settings?.hasSecret ? t('common.type_to_change') : 'secret'}
              autoComplete="new-password"
              className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
            {settings?.hasSecret && (
              <button
                type="button"
                onClick={() => void clearSecret()}
                className="text-[11px] text-rose-300 hover:text-rose-200 mt-1"
              >
                {t('storage.clear_secret')}
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
              {t('storage.default_bucket')}
            </div>
            <input
              value={defaultBucket}
              onChange={(e) => setDefaultBucket(e.target.value)}
              placeholder="scenter-backups"
              className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
            <div className="text-[11px] text-zinc-500 mt-1">
              {t('storage.default_bucket_hint')}
            </div>
          </div>
          <div className="flex flex-col justify-end gap-2 pb-1">
            <label className="flex items-center gap-2 text-[12.5px] text-zinc-300">
              <input
                type="checkbox"
                checked={pathStyle}
                onChange={(e) => setPathStyle(e.target.checked)}
              />
              <span><Trans t={t} i18nKey="storage.path_style" components={{ dim: <span className="text-zinc-500" /> }} /></span>
            </label>
            <label className="flex items-center gap-2 text-[12.5px] text-zinc-300">
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
              />
              <span>
                {active ? (
                  <Trans t={t} i18nKey="storage.active" components={{ dim: <span className="text-zinc-500" /> }} />
                ) : (
                  <Trans t={t} i18nKey="storage.inactive" components={{ dim: <span className="text-zinc-500" /> }} />
                )}
              </span>
            </label>
          </div>
        </div>

        {/* Buckets por finalidade — sugestões vêm do "Testar conexão" + os
            criados pelo botão "Criar bucket" abaixo. */}
        <datalist id="os-discovered-buckets">
          {Array.from(new Set([...(testResult?.buckets ?? []), ...createdBuckets])).map((b) => (
            <option key={b} value={b} />
          ))}
        </datalist>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
              {t('storage.tickets_bucket')}
            </div>
            <input
              list="os-discovered-buckets"
              value={ticketsBucket}
              onChange={(e) => setTicketsBucket(e.target.value)}
              placeholder="scenter-tickets"
              className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
            <div className="text-[11px] text-zinc-500 mt-1">
              {t('storage.tickets_bucket_hint')}
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
              {t('storage.backups_bucket')}
            </div>
            <input
              list="os-discovered-buckets"
              value={backupsBucket}
              onChange={(e) => setBackupsBucket(e.target.value)}
              placeholder="scenter-backups"
              className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
            <div className="text-[11px] text-zinc-500 mt-1">
              {t('storage.backups_bucket_hint')}
            </div>
          </div>
        </div>

        {/* Criar bucket sob demanda. Use "Testar conexão" pra listar os
            existentes (eles aparecem como sugestão nos campos acima). */}
        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
            {t('storage.create_bucket')}
          </div>
          <div className="flex gap-2">
            <input
              value={newBucket}
              onChange={(e) => setNewBucket(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void createBucket();
                }
              }}
              placeholder={t('storage.new_bucket_placeholder')}
              className="flex-1 font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
            <button
              type="button"
              onClick={() => void createBucket()}
              disabled={creatingBucket || !newBucket.trim()}
              className="rounded-md border hairline px-3 py-1.5 text-[12.5px] text-zinc-200 hover:bg-white/[.05] disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
            >
              {creatingBucket ? t('storage.creating_bucket') : t('storage.create_bucket')}
            </button>
          </div>
          <div className="text-[11px] text-zinc-500 mt-1">
            {t('storage.create_bucket_hint')}
          </div>
        </div>

        {error && (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-2 text-[12px] text-rose-200">
            {error}
          </div>
        )}
        {hint && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-2 text-[12px] text-emerald-200">
            {hint}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t hairline">
          <Btn
            variant="outline"
            size="sm"
            disabled={testing || saving}
            onClick={() => void runTest()}
          >
            {testing ? t('common.testing') : t('common.test_connection')}
          </Btn>
          <Btn variant="primary" size="sm" disabled={saving} onClick={() => void save()}>
            {saving ? t('common.saving') : t('common.save_config')}
          </Btn>
        </div>
      </Card>

      {testResult && (
        <Card
          className={`p-4 border ${
            testResult.ok
              ? 'border-emerald-500/30 bg-emerald-500/5'
              : 'border-rose-500/30 bg-rose-500/5'
          }`}
        >
          <div className="text-[13px] font-medium mb-2 flex items-center gap-2">
            <span
              className={`inline-block w-2 h-2 rounded-full ${
                testResult.ok ? 'bg-emerald-400' : 'bg-rose-400'
              }`}
            />
            {testResult.ok ? t('storage.ok') : t('storage.failed')}
          </div>
          <dl className="grid grid-cols-[140px_1fr] gap-y-1 text-[12.5px] font-mono">
            <dt className="text-zinc-500">{t('common.latency')}</dt>
            <dd className="text-zinc-200">
              {testResult.latencyMs != null ? `${testResult.latencyMs} ms` : '—'}
            </dd>
            <dt className="text-zinc-500">Buckets</dt>
            <dd className="text-zinc-200">
              {testResult.buckets.length > 0 ? testResult.buckets.length : '—'}
            </dd>
            {testResult.error && (
              <>
                <dt className="text-zinc-500">{t('common.error')}</dt>
                <dd className="text-rose-200 break-words">{testResult.error}</dd>
              </>
            )}
          </dl>
          {testResult.buckets.length > 0 && (
            <div className="mt-3 pt-3 border-t hairline">
              <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1.5 font-mono">
                {t('storage.buckets_found')}
              </div>
              <div className="flex flex-wrap gap-1">
                {testResult.buckets.slice(0, 30).map((b) => (
                  <span
                    key={b}
                    className="text-[11.5px] font-mono px-1.5 py-0.5 rounded bg-white/[.04] text-zinc-300 ring-1 ring-white/[.06]"
                  >
                    {b}
                  </span>
                ))}
                {testResult.buckets.length > 30 && (
                  <span className="text-[11px] text-zinc-500 italic">
                    + {testResult.buckets.length - 30}
                  </span>
                )}
              </div>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}


export function AISettingsScreen() {
  const { t } = useTranslation('admin-settings');
  const [settings, setSettings] = useState<AISettingsDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [provider, setProvider] = useState<AIProvider>('ollama');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<AITestResult | null>(null);
  const [savedHint, setSavedHint] = useState(false);
  // Models list — populated by clicking "Carregar modelos". When the list
  // exists, the `model` field renders as a <select>; until then, it's a
  // free-form text input.
  const [modelsResult, setModelsResult] = useState<AIListModelsResult | null>(null);
  const [loadingModels, setLoadingModels] = useState(false);

  const providerDef = AI_PROVIDERS.find((p) => p.id === provider) ?? AI_PROVIDERS[0]!;

  // Initial fetch — hydrate form from server.
  useEffect(() => {
    void (async () => {
      try {
        const s = await api.getAISettings();
        setSettings(s);
        setProvider(s.provider);
        setBaseUrl(s.baseUrl ?? '');
        setModel(s.model ?? '');
        setActive(s.active);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const handleProviderChange = (id: AIProvider) => {
    setProvider(id);
    const def = AI_PROVIDERS.find((p) => p.id === id)!;
    if (!baseUrl) setBaseUrl(def.defaultBase);
    if (!model) setModel(def.defaultModel);
    setTestResult(null);
    setModelsResult(null);
  };

  const loadModels = async () => {
    setError(null);
    setLoadingModels(true);
    try {
      const r = await api.listAIModels({
        provider,
        apiKey: apiKey.length > 0 ? apiKey : undefined,
        baseUrl: baseUrl.trim() || null,
      });
      setModelsResult(r);
      // If the persisted model isn't in the list, leave selection blank so
      // the user picks something valid.
      if (r.ok && model && !r.models.includes(model)) {
        // keep the value as-is — user can still type it if they want
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingModels(false);
    }
  };

  const save = async () => {
    setError(null);
    setSavedHint(false);
    setSaving(true);
    try {
      // apiKey is sent only when the user typed something. Empty string + a
      // previously-saved key means "clear", so we only forward apiKey when
      // user explicitly typed.
      const patch: AISettingsUpdateInput = {
        provider,
        baseUrl: baseUrl.trim() || null,
        model: model.trim() || null,
        active,
      };
      if (apiKey.length > 0) patch.apiKey = apiKey;
      const s = await api.updateAISettings(patch);
      setSettings(s);
      setApiKey('');
      setSavedHint(true);
      setTimeout(() => setSavedHint(false), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setError(null);
    setTestResult(null);
    setTesting(true);
    try {
      const r = await api.testAI({
        provider,
        apiKey: apiKey.length > 0 ? apiKey : undefined,
        baseUrl: baseUrl.trim() || null,
        model: model.trim() || null,
      });
      setTestResult(r);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  const clearKey = async () => {
    if (!confirm(t('ai.confirm_clear_key'))) return;
    setSaving(true);
    try {
      const s = await api.updateAISettings({ apiKey: '' });
      setSettings(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">{t('common.loading')}</div>;
  }

  return (
    <div className="p-5 max-w-3xl mx-auto w-full space-y-4">
      <div>
        <h1 className="text-[22px] font-medium tracking-tight">{t('ai.title')}</h1>
        <p className="text-[13px] text-zinc-500 mt-0.5">
          {t('ai.intro')}
        </p>
      </div>

      <Card className="p-5 space-y-5">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-2">{t('common.provider')}</div>
          <div className="grid sm:grid-cols-3 gap-2">
            {AI_PROVIDERS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handleProviderChange(p.id)}
                className={`text-left rounded-md border p-3 transition-colors ${
                  provider === p.id
                    ? 'border-[color:var(--accent)]/50 bg-[color:var(--accent-soft)]'
                    : 'hairline hover:bg-white/[.025]'
                }`}
              >
                <div className="text-[13px] font-medium text-zinc-100">{p.name}</div>
                <div className="text-[11px] text-zinc-500 font-mono mt-1">
                  {t(`ai.key_mode.${p.keyMode}`)}
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <Field label={t('ai.base_url')} v={baseUrl} onChange={setBaseUrl} mono />
          <div>
            <div className="flex items-baseline justify-between mb-1">
              <span className="text-[11px] uppercase tracking-wider text-zinc-500">{t('ai.model')}</span>
              <button
                type="button"
                onClick={() => void loadModels()}
                disabled={loadingModels}
                className="text-[11px] text-zinc-400 hover:text-[color:var(--accent)] inline-flex items-center gap-1 disabled:opacity-50"
              >
                <I.Refresh size={11} />{' '}
                {loadingModels ? t('common.loading') : modelsResult ? t('ai.reload') : t('ai.load_models')}
              </button>
            </div>
            {modelsResult && modelsResult.ok && modelsResult.models.length > 0 ? (
              <select
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent"
              >
                <option value="">{t('ai.select')}</option>
                {modelsResult.models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
                {model && !modelsResult.models.includes(model) && (
                  <option value={model}>{t('ai.current_not_listed', { model })}</option>
                )}
              </select>
            ) : (
              <input
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent"
              />
            )}
          </div>
        </div>
        <div className="-mt-2 text-[11px] text-zinc-500 font-mono">{t(`ai.model_hint.${providerDef.id}`)}</div>

        {modelsResult && (
          <div
            className={`rounded-md border px-3 py-2 text-[12px] font-mono ${
              modelsResult.ok
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
            }`}
          >
            {modelsResult.ok ? (
              <>
                <Trans
                  t={t}
                  i18nKey="ai.models_available"
                  count={modelsResult.count}
                  values={{ latency: modelsResult.latencyMs, provider: modelsResult.provider }}
                  components={{
                    strong: <strong />,
                  }}
                />
                {provider === 'ollama' && modelsResult.count === 0 && (
                  <div className="mt-1 text-zinc-400 text-[11.5px]">
                    <Trans
                      t={t}
                      i18nKey="ai.no_models_ollama"
                      components={{
                        b: <span className="text-zinc-300" />,
                      }}
                    />
                  </div>
                )}
              </>
            ) : (
              <>
                {t('ai.models_failed', { latency: modelsResult.latencyMs })}
                {modelsResult.error && <div className="mt-1 break-all">{modelsResult.error}</div>}
              </>
            )}
          </div>
        )}

        {providerDef.keyMode !== 'none' && (
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
              {t('ai.api_key')}{providerDef.keyMode === 'optional' && ` ${t('ai.optional')}`}
            </div>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={
                settings?.hasApiKey
                  ? t('ai.key_saved_placeholder')
                  : providerDef.keyMode === 'optional'
                    ? t('ai.key_optional_placeholder')
                    : t('ai.key_paste_placeholder')
              }
              className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] text-zinc-100 ring-accent font-mono"
            />
            <div className="mt-1 text-[11px] text-zinc-500 font-mono flex justify-between">
              <span>
                {settings?.hasApiKey
                  ? t('ai.key_saved_hint')
                  : providerDef.keyMode === 'optional'
                    ? t('ai.key_none_optional_hint')
                    : t('ai.key_none_hint')}
              </span>
              {settings?.hasApiKey && (
                <button
                  type="button"
                  onClick={() => void clearKey()}
                  className="text-rose-400 hover:text-rose-300"
                >
                  {t('ai.remove_key')}
                </button>
              )}
            </div>
          </div>
        )}

        <label className="flex items-start gap-3 p-3 rounded-md border hairline cursor-pointer">
          <input
            type="checkbox"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
            className="mt-0.5 accent-[color:var(--accent)]"
          />
          <div className="flex-1">
            <div className="text-[13px] text-zinc-100">{t('ai.enable')}</div>
            <div className="text-[11.5px] text-zinc-500">
              {t('ai.enable_hint')}
            </div>
          </div>
        </label>

        {testResult && (
          <div
            className={`rounded-md border px-3 py-2.5 text-[12.5px] font-mono ${
              testResult.ok
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
            }`}
          >
            {testResult.ok ? (
              <>
                <Trans
                  t={t}
                  i18nKey="ai.test_ok"
                  values={{
                    provider: testResult.provider,
                    model: testResult.model,
                    latency: testResult.latencyMs,
                  }}
                  components={{
                    strong: <strong />,
                    b: <span className="text-zinc-300" />,
                  }}
                />
                {testResult.reply && (
                  <div className="mt-1 text-zinc-300 text-[12px] non-font-mono italic">
                    "{testResult.reply}"
                  </div>
                )}
              </>
            ) : (
              <>
                <Trans
                  t={t}
                  i18nKey="ai.test_failed"
                  values={{ provider: testResult.provider, latency: testResult.latencyMs }}
                  components={{
                    strong: <strong />,
                  }}
                />
                {testResult.error && <div className="mt-1 break-all">{testResult.error}</div>}
              </>
            )}
          </div>
        )}

        {error && (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
            {error}
          </div>
        )}

        <div className="flex justify-between items-center pt-3 border-t hairline">
          <Btn variant="outline" size="md" onClick={() => void test()} disabled={testing || saving}>
            <I.Zap size={12} /> {testing ? t('common.testing') : t('common.test_connection')}
          </Btn>
          <div className="flex items-center gap-3">
            {savedHint && (
              <span className="text-[12px] text-emerald-300 font-mono">{t('ai.saved')}</span>
            )}
            <Btn variant="primary" size="md" onClick={() => void save()} disabled={saving || testing}>
              {saving ? t('common.saving') : t('common.save')}
            </Btn>
          </div>
        </div>

        {settings?.updatedAt && (
          <div className="text-[11px] text-zinc-500 font-mono pt-2 border-t hairline">
            {settings.updatedBy ? (
              <Trans
                t={t}
                i18nKey="common.last_change_by"
                values={{ date: fmtDateTime(settings.updatedAt), by: settings.updatedBy }}
                components={{ b: <span className="text-zinc-300" /> }}
              />
            ) : (
              t('common.last_change', { date: fmtDateTime(settings.updatedAt) })
            )}
          </div>
        )}
      </Card>

      {/* Chat de teste escondido no MVP — ferramenta de debug útil mas não
          é a feature pela qual cliente paga. Reativar trocando false → true
          quando IA virar feature visível (ex.: "Explicar este alerta"). */}
      {false && <AIChatPanel settings={settings} />}
    </div>
  );
}


/**
 * Chatbot pra testar o provider configurado em conversa multi-turno.
 * Mensagens só vivem em memória — recarregar a página perde tudo.
 * Usa SEMPRE a config salva (não os campos não-salvos do form acima).
 */
// Não-exportado: usado só por AISettingsScreen (mesmo arquivo).
function AIChatPanel({ settings }: { settings: AISettingsDTO | null }) {
  const { t } = useTranslation('admin-settings');
  const [messages, setMessages] = useState<AIChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastMeta, setLastMeta] = useState<{ model: string | null; latencyMs: number } | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // Auto-scroll pro fim quando chega mensagem nova
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, sending]);

  const send = async () => {
    const text = input.trim();
    if (!text || sending) return;
    const next: AIChatMessage[] = [...messages, { role: 'user', content: text }];
    // Já anexamos uma bolha de assistant vazia que será preenchida em tempo
    // real conforme os chunks chegam.
    setMessages([...next, { role: 'assistant', content: '' }]);
    setInput('');
    setError(null);
    setSending(true);
    let acc = '';
    try {
      await api.chatAIStream({ messages: next }, (e) => {
        if (e.type === 'chunk') {
          acc += e.text;
          setMessages((curr) => {
            // substitui sempre o último item (assistant em construção)
            const copy = curr.slice(0, -1);
            copy.push({ role: 'assistant', content: acc });
            return copy;
          });
        } else if (e.type === 'done') {
          setLastMeta({ model: e.model, latencyMs: e.latencyMs });
        } else if (e.type === 'error') {
          setError(e.error);
        }
      });
      // Se a resposta saiu vazia (erro silencioso do provider), remove a bolha
      if (!acc) {
        setMessages((curr) => curr.slice(0, -1));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      // remove bolha vazia se nada chegou
      if (!acc) {
        setMessages((curr) => curr.slice(0, -1));
      }
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  };

  const clear = () => {
    if (messages.length === 0) return;
    setMessages([]);
    setError(null);
    setLastMeta(null);
  };

  const disabled = !settings?.active;

  return (
    <Card className="p-5 space-y-3">
      <div className="flex items-baseline justify-between">
        <div>
          <h2 className="text-[15px] font-medium tracking-tight">{t('chat.title')}</h2>
          <p className="text-[12px] text-zinc-500 mt-0.5">
            {t('chat.subtitle')}
          </p>
        </div>
        <button
          type="button"
          onClick={clear}
          disabled={messages.length === 0 || sending}
          className="text-[11px] text-zinc-400 hover:text-rose-300 disabled:opacity-40"
        >
          {t('chat.clear')}
        </button>
      </div>

      {disabled && (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-200 font-mono">
          {t('chat.disabled_notice')}
        </div>
      )}

      <div
        ref={scrollRef}
        className="rounded-md border hairline bg-black/20 p-3 h-[360px] overflow-y-auto space-y-3"
      >
        {messages.length === 0 && !sending && (
          <div className="text-[12px] text-zinc-500 font-mono italic text-center pt-24">
            {t('chat.empty')}
          </div>
        )}
        {messages.map((m, i) => {
          const isLast = i === messages.length - 1;
          const isStreaming = isLast && sending && m.role === 'assistant';
          const isEmptyStreaming = isStreaming && m.content === '';
          return (
            <div
              key={i}
              className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[85%] rounded-md px-3 py-2 text-[13px] whitespace-pre-wrap break-words ${
                  m.role === 'user'
                    ? 'bg-[color:var(--accent-soft)] border border-[color:var(--accent)]/30 text-zinc-100'
                    : 'bg-white/[.04] border hairline text-zinc-200'
                }`}
              >
                {isEmptyStreaming ? (
                  <span className="text-zinc-500 font-mono italic">{t('chat.thinking')}</span>
                ) : (
                  <>
                    {m.content}
                    {isStreaming && (
                      <span className="inline-block w-1.5 h-3.5 ml-0.5 bg-zinc-400 animate-pulse align-text-bottom" />
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {error && (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono break-all">
          {error}
        </div>
      )}

      <div className="flex gap-2 items-end">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
          rows={2}
          placeholder={disabled ? t('chat.placeholder_disabled') : t('chat.placeholder')}
          disabled={disabled || sending}
          className="flex-1 rounded-md border hairline bg-black/20 px-2.5 py-2 text-[13px] text-zinc-100 ring-accent resize-none disabled:opacity-50"
        />
        <Btn
          variant="primary"
          size="md"
          onClick={() => void send()}
          disabled={disabled || sending || !input.trim()}
        >
          {sending ? '…' : t('chat.send')}
        </Btn>
      </div>

      {lastMeta && (
        <div className="text-[11px] text-zinc-500 font-mono">
          <Trans
            t={t}
            i18nKey="chat.last_reply"
          values={{ model: lastMeta.model ?? '—', latency: lastMeta.latencyMs }}
            components={{
              b: <span className="text-zinc-300" />,
            }}
          />
        </div>
      )}
    </Card>
  );
}
