// LandingContentScreen — admin edita textos da landing por idioma.
//
// Carrega:
//   - catálogo de keys (KNOWN_LANDING_KEYS do backend)
//   - overrides atuais por (locale, key)
//   - defaults vindos do i18n bundle local do front
//
// Permite editar inline, salvar individual e reverter pro default.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { I } from '@/components/icons';
import { Btn, Card } from '@/components/ui';
import { api } from '@/lib/api';
import { LOCALE_LABELS } from '@/lib/locale';
import { useToast } from '@/components/Toast';

type Locale = string;
type Group = 'hero' | 'seo';

interface KeyDef {
  key: string;
  label: string;
  group: Group;
  multiline: boolean;
  hint?: string;
  maxChars?: number;
}

type Overrides = Record<Locale, Record<string, string>>;

const localeLabel = (loc: string) =>
  LOCALE_LABELS[loc] ? `${LOCALE_LABELS[loc].flag} ${LOCALE_LABELS[loc].native}` : loc;

function getDefaultFromI18n(locale: string, key: string): string {
  // i18n.getResource(locale, namespace, dotted.key) retorna string ou undefined
  const v = i18n.getResource(locale, 'landing', key);
  return typeof v === 'string' ? v : '';
}

export function LandingContentScreen() {
  const { t } = useTranslation('admin');
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<Set<string>>(new Set()); // chave = `${locale}|${key}`
  const [error, setError] = useState<string | null>(null);
  const [locales, setLocales] = useState<Locale[]>([]);
  const [keys, setKeys] = useState<KeyDef[]>([]);
  const [overrides, setOverrides] = useState<Overrides>({});

  const [activeLocale, setActiveLocale] = useState<Locale>('pt-BR');
  const [activeGroup, setActiveGroup] = useState<Group>('hero');

  // Estado local dos inputs (não persistido até clicar salvar): `${locale}|${key}` → value
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await api.adminListLandingContent();
      setLocales(r.locales);
      setKeys(r.keys);
      setOverrides(r.overrides);
      if (!r.locales.includes(activeLocale) && r.locales.length > 0) {
        setActiveLocale(r.locales[0]!);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [activeLocale]);

  useEffect(() => {
    void load();
  }, [load]);

  const visibleKeys = useMemo(() => keys.filter((k) => k.group === activeGroup), [keys, activeGroup]);

  const getCurrentValue = (locale: string, key: string): string => {
    const draftKey = `${locale}|${key}`;
    if (drafts[draftKey] !== undefined) return drafts[draftKey]!;
    const override = overrides[locale]?.[key];
    if (override !== undefined) return override;
    return getDefaultFromI18n(locale, key);
  };

  const hasOverride = (locale: string, key: string): boolean =>
    overrides[locale]?.[key] !== undefined;

  const hasDraft = (locale: string, key: string): boolean => {
    const draftKey = `${locale}|${key}`;
    if (drafts[draftKey] === undefined) return false;
    const cur = drafts[draftKey]!;
    const persisted = overrides[locale]?.[key] ?? getDefaultFromI18n(locale, key);
    return cur !== persisted;
  };

  const setDraft = (locale: string, key: string, value: string) => {
    setDrafts((prev) => ({ ...prev, [`${locale}|${key}`]: value }));
  };

  const clearDraft = (locale: string, key: string) => {
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[`${locale}|${key}`];
      return next;
    });
  };

  const save = async (locale: string, key: string) => {
    const draftKey = `${locale}|${key}`;
    const value = drafts[draftKey];
    if (value === undefined) return;
    setSaving((s) => new Set(s).add(draftKey));
    try {
      const r = await api.adminPutLandingContent({ locale, key, value });
      setOverrides((prev) => {
        const next: Overrides = { ...prev, [locale]: { ...(prev[locale] ?? {}) } };
        if (r.deleted) delete next[locale]![key];
        else next[locale]![key] = value.trim();
        return next;
      });
      clearDraft(locale, key);
      toast.success(t('landing_content.saved'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving((s) => {
        const next = new Set(s);
        next.delete(draftKey);
        return next;
      });
    }
  };

  const revert = async (locale: string, key: string) => {
    const draftKey = `${locale}|${key}`;
    setSaving((s) => new Set(s).add(draftKey));
    try {
      await api.adminDeleteLandingContent(locale, key);
      setOverrides((prev) => {
        const next: Overrides = { ...prev, [locale]: { ...(prev[locale] ?? {}) } };
        delete next[locale]![key];
        return next;
      });
      clearDraft(locale, key);
      toast.success(t('landing_content.reverted'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving((s) => {
        const next = new Set(s);
        next.delete(draftKey);
        return next;
      });
    }
  };

  if (loading) {
    return (
      <div className="p-5 text-zinc-500 font-mono text-[12.5px]">
        {t('landing_content.loading')}
      </div>
    );
  }
  if (error) {
    return (
      <div className="p-5 max-w-2xl mx-auto w-full">
        <Card className="p-5 border-rose-500/30 bg-rose-500/10">
          <div className="text-rose-200 text-[13px] font-mono">{error}</div>
          <Btn variant="ghost" size="sm" onClick={() => void load()}>
            <I.Refresh size={12} /> {t('landing_content.retry')}
          </Btn>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-5 max-w-4xl mx-auto w-full space-y-4">
      <div>
        <h1 className="text-[22px] font-medium tracking-tight">
          {t('landing_content.title')}
        </h1>
        <p className="text-[13px] text-zinc-500 mt-0.5">
          {t('landing_content.subtitle')}
        </p>
      </div>

      {/* Locale switcher */}
      <div className="flex gap-2 flex-wrap">
        {locales.map((loc) => (
          <button
            key={loc}
            type="button"
            onClick={() => setActiveLocale(loc)}
            className={
              'px-3 py-1.5 rounded-md text-[13px] border hairline transition-colors ' +
              (activeLocale === loc
                ? 'bg-[color:var(--accent-soft)] text-[color:var(--accent)] border-[color:var(--accent)]/40'
                : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[.04]')
            }
          >
            {localeLabel(loc)}
          </button>
        ))}
      </div>

      {/* Group switcher */}
      <div className="flex gap-2 flex-wrap">
        {(['hero', 'seo'] as Group[]).map((g) => (
          <button
            key={g}
            type="button"
            onClick={() => setActiveGroup(g)}
            className={
              'px-2.5 py-1 rounded text-[12px] font-mono uppercase tracking-wider transition-colors ' +
              (activeGroup === g
                ? 'text-zinc-100 border-b-2 border-[color:var(--accent)]'
                : 'text-zinc-500 hover:text-zinc-300')
            }
          >
            {t(`landing_content.groups.${g}`)}
          </button>
        ))}
      </div>

      {/* Fields list */}
      <div className="space-y-3">
        {visibleKeys.map((def) => {
          const current = getCurrentValue(activeLocale, def.key);
          const isOverride = hasOverride(activeLocale, def.key);
          const dirty = hasDraft(activeLocale, def.key);
          const savingKey = `${activeLocale}|${def.key}`;
          const isSaving = saving.has(savingKey);
          const over = (current?.length ?? 0) > (def.maxChars ?? Number.MAX_SAFE_INTEGER);

          return (
            <Card key={def.key} className="p-4">
              <div className="flex items-start justify-between gap-3 mb-2">
                <div>
                  <div className="text-[13px] text-zinc-100 font-medium">{def.label}</div>
                  <div className="text-[10.5px] text-zinc-500 font-mono mt-0.5">{def.key}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {isOverride && (
                    <span className="px-2 py-0.5 rounded-full text-[10.5px] font-mono border border-[color:var(--accent)]/40 text-[color:var(--accent)] bg-[color:var(--accent-soft)]">
                      {t('landing_content.badge_custom')}
                    </span>
                  )}
                  {!isOverride && (
                    <span className="px-2 py-0.5 rounded-full text-[10.5px] font-mono border hairline text-zinc-500">
                      {t('landing_content.badge_default')}
                    </span>
                  )}
                </div>
              </div>

              {def.multiline ? (
                <textarea
                  value={current}
                  onChange={(e) => setDraft(activeLocale, def.key, e.target.value)}
                  rows={3}
                  className="w-full rounded-md border hairline bg-black/20 px-2.5 py-2 text-[13px] text-zinc-100 ring-accent resize-y"
                  placeholder={getDefaultFromI18n(activeLocale, def.key)}
                />
              ) : (
                <input
                  type="text"
                  value={current}
                  onChange={(e) => setDraft(activeLocale, def.key, e.target.value)}
                  className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] text-zinc-100 ring-accent"
                  placeholder={getDefaultFromI18n(activeLocale, def.key)}
                />
              )}

              <div className="mt-1.5 flex items-center justify-between gap-3 flex-wrap">
                <div className="text-[11px] text-zinc-500 font-mono leading-relaxed flex-1 min-w-0">
                  {def.hint && <span>{def.hint}</span>}
                  {def.maxChars && (
                    <span className={over ? 'text-rose-400 ml-2' : 'ml-2'}>
                      {current.length}/{def.maxChars}
                    </span>
                  )}
                </div>
                <div className="flex gap-1.5">
                  {isOverride && (
                    <Btn
                      variant="ghost"
                      size="sm"
                      disabled={isSaving}
                      onClick={() => void revert(activeLocale, def.key)}
                    >
                      <I.Refresh size={11} /> {t('landing_content.revert')}
                    </Btn>
                  )}
                  <Btn
                    variant={dirty ? 'primary' : 'outline'}
                    size="sm"
                    disabled={!dirty || isSaving}
                    onClick={() => void save(activeLocale, def.key)}
                  >
                    {isSaving ? t('landing_content.saving') : t('landing_content.save')}
                  </Btn>
                </div>
              </div>
            </Card>
          );
        })}
      </div>

      <div className="text-[11px] text-zinc-500 font-mono pt-4 border-t hairline">
        {t('landing_content.footer_note')}
      </div>
    </div>
  );
}
