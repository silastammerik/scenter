// AiKeysScreen — aba "IA" das Configurações do workspace.
//
// Cada workspace conecta a própria chave de API por provedor. A chave é
// write-only: o campo nunca vem preenchido e a API só devolve o estado
// ("tem chave", modelo, último teste). Nada aqui envia dados do workspace
// para o provedor — só salvar, testar e remover a chave.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type {
  WorkspaceAiKeyDTO,
  WorkspaceAiKeysResponse,
  WorkspaceAiProvider,
} from '@repo/types';
import { I } from '@/components/icons';
import { Btn, Card } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDateTime } from '@/lib/intl';

// Nomes de produto — não são traduzidos.
const PROVIDER_NAMES: Record<WorkspaceAiProvider, string> = {
  anthropic: 'Claude (Anthropic)',
  openai: 'OpenAI',
  gemini: 'Gemini (Google)',
  xai: 'Grok (xAI)',
};

type Notice = { kind: 'ok' | 'error'; text: string };

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function AiKeysScreen() {
  const { t } = useTranslation('settings');
  const [data, setData] = useState<WorkspaceAiKeysResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = async () => {
    try {
      setData(await api.listWorkspaceAiKeys());
      setError(null);
    } catch (err) {
      setError(errText(err));
    }
  };

  useEffect(() => {
    void reload();
  }, []);

  return (
    <div className="space-y-4">
      <Card className="p-5 space-y-3">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">
            {t('aikeys.title')}
          </div>
          <p className="text-[12.5px] text-zinc-500 mt-1 leading-relaxed">{t('aikeys.subtitle')}</p>
        </div>

        {error && (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 break-words">
            {error}
          </div>
        )}

        {data && !data.encryptionReady && (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[12.5px] text-amber-200 flex gap-2">
            <I.AlertTri size={14} className="shrink-0 mt-0.5" />
            <span>{t('aikeys.encryption_missing')}</span>
          </div>
        )}

        {data && !data.canManage && (
          <div className="rounded-md border hairline px-3 py-2 text-[12.5px] text-zinc-400 flex gap-2">
            <I.Lock size={14} className="shrink-0 mt-0.5" />
            <span>{t('aikeys.read_only')}</span>
          </div>
        )}

        {!data && !error && <div className="text-[12.5px] text-zinc-500">{t('aikeys.loading')}</div>}
      </Card>

      {data?.providers.map((row) => (
        <ProviderCard
          key={row.provider}
          row={row}
          canManage={data.canManage}
          encryptionReady={data.encryptionReady}
          onChanged={reload}
        />
      ))}
    </div>
  );
}

function ProviderCard({
  row,
  canManage,
  encryptionReady,
  onChanged,
}: {
  row: WorkspaceAiKeyDTO;
  canManage: boolean;
  encryptionReady: boolean;
  onChanged: () => Promise<void>;
}) {
  const { t } = useTranslation('settings');
  const name = PROVIDER_NAMES[row.provider];
  // A chave digitada vive só neste estado e é limpa logo após o envio.
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(row.model ?? '');
  const [models, setModels] = useState<string[] | null>(null);
  const [busy, setBusy] = useState<null | 'save' | 'test' | 'models' | 'other'>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => {
    setModel(row.model ?? '');
  }, [row.model]);

  const run = async (kind: NonNullable<typeof busy>, fn: () => Promise<Notice | null>) => {
    if (busy) return;
    setBusy(kind);
    setNotice(null);
    try {
      const out = await fn();
      if (out) setNotice(out);
    } catch (err) {
      setNotice({ kind: 'error', text: errText(err) });
    } finally {
      setBusy(null);
    }
  };

  const modelTrimmed = model.trim();
  const modelChanged = modelTrimmed !== (row.model ?? '');

  const save = () =>
    run('save', async () => {
      const key = apiKey.trim();
      if (!key) return null;
      await api.saveWorkspaceAiKey(row.provider, {
        apiKey: key,
        ...(modelTrimmed ? { model: modelTrimmed } : {}),
      });
      setApiKey('');
      await onChanged();
      return { kind: 'ok', text: t('aikeys.saved') };
    });

  const saveModel = () =>
    run('other', async () => {
      await api.updateWorkspaceAiKey(row.provider, { model: modelTrimmed || null });
      await onChanged();
      return { kind: 'ok', text: t('aikeys.model_saved') };
    });

  const test = () =>
    run('test', async () => {
      const out = await api.testWorkspaceAiKey(row.provider);
      await onChanged();
      return out.ok
        ? { kind: 'ok', text: t('aikeys.test_ok', { ms: out.latencyMs }) }
        : { kind: 'error', text: t('aikeys.test_failed', { error: out.error ?? '' }) };
    });

  const loadModels = () =>
    run('models', async () => {
      const out = await api.listWorkspaceAiModels(row.provider);
      setModels(out.models);
      return { kind: 'ok', text: t('aikeys.models_loaded', { count: out.models.length }) };
    });

  const remove = () => {
    if (!window.confirm(t('aikeys.confirm_remove', { provider: name }))) return;
    void run('other', async () => {
      await api.deleteWorkspaceAiKey(row.provider);
      setModels(null);
      await onChanged();
      return { kind: 'ok', text: t('aikeys.removed') };
    });
  };

  const patch = (p: { active?: boolean; isDefault?: boolean }) =>
    run('other', async () => {
      await api.updateWorkspaceAiKey(row.provider, p);
      await onChanged();
      return null;
    });

  const listId = `aikeys-models-${row.provider}`;
  const inputCls =
    'w-full h-8 rounded-md border hairline bg-transparent px-2.5 text-[13px] outline-none ring-accent disabled:opacity-50';

  return (
    <Card className="p-5 space-y-3">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <div className="text-[14px] font-medium flex items-center gap-2 flex-wrap">
            {name}
            {row.hasKey && row.isDefault && (
              <span className="text-[10.5px] uppercase tracking-wider rounded px-1.5 py-0.5 bg-[color:var(--accent-soft)] text-[color:var(--accent)]">
                {t('aikeys.default_badge')}
              </span>
            )}
            {row.hasKey && !row.active && (
              <span className="text-[10.5px] uppercase tracking-wider rounded px-1.5 py-0.5 border hairline text-zinc-500">
                {t('aikeys.inactive_badge')}
              </span>
            )}
          </div>
          <div className="text-[12px] mt-1 flex items-center gap-1.5">
            {row.hasKey ? (
              <span className="text-emerald-500 inline-flex items-center gap-1">
                <I.Check size={12} /> {t('aikeys.key_saved')}
              </span>
            ) : (
              <span className="text-zinc-500">{t('aikeys.no_key')}</span>
            )}
          </div>
          {row.hasKey && (
            <div className="text-[11.5px] text-zinc-500 mt-1 space-y-0.5">
              <div className={row.lastTestOk === false ? 'text-rose-400' : undefined}>
                {row.lastTestedAt
                  ? t(row.lastTestOk ? 'aikeys.last_test_ok' : 'aikeys.last_test_failed', {
                      date: fmtDateTime(row.lastTestedAt),
                    })
                  : t('aikeys.never_tested')}
              </div>
              {row.updatedAt && (
                <div>{t('aikeys.updated_at', { date: fmtDateTime(row.updatedAt) })}</div>
              )}
            </div>
          )}
        </div>

        {row.hasKey && canManage && (
          <div className="flex gap-2 flex-wrap">
            <Btn variant="outline" size="sm" disabled={!!busy} onClick={() => void test()}>
              <I.Refresh size={12} /> {busy === 'test' ? t('aikeys.testing') : t('aikeys.test')}
            </Btn>
            {row.active && !row.isDefault && (
              <Btn variant="ghost" size="sm" disabled={!!busy} onClick={() => void patch({ isDefault: true })}>
                {t('aikeys.set_default')}
              </Btn>
            )}
            <Btn variant="ghost" size="sm" disabled={!!busy} onClick={() => void patch({ active: !row.active })}>
              {row.active ? t('aikeys.deactivate') : t('aikeys.activate')}
            </Btn>
            <Btn variant="danger" size="sm" disabled={!!busy} onClick={remove}>
              <I.Trash size={12} /> {t('aikeys.remove')}
            </Btn>
          </div>
        )}
      </div>

      {notice && (
        <div
          role="status"
          className={`rounded-md border px-3 py-2 text-[12.5px] break-words ${
            notice.kind === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
          }`}
        >
          {notice.text}
        </div>
      )}

      {canManage && (
        <form
          className="grid gap-3 sm:grid-cols-2"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label className="block space-y-1">
            <span className="text-[11.5px] text-zinc-500">{t('aikeys.api_key_label')}</span>
            <input
              type="password"
              name={`ai-key-${row.provider}`}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={t(
                row.hasKey ? 'aikeys.api_key_placeholder_replace' : 'aikeys.api_key_placeholder_new',
              )}
              autoComplete="new-password"
              spellCheck={false}
              disabled={!encryptionReady || busy === 'save'}
              className={`${inputCls} font-mono`}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[11.5px] text-zinc-500">{t('aikeys.model_label')}</span>
            <input
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder={t('aikeys.model_placeholder', { model: row.defaultModel })}
              list={listId}
              spellCheck={false}
              autoComplete="off"
              className={`${inputCls} font-mono`}
            />
            <datalist id={listId}>
              {(models ?? []).map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </label>
          <div className="sm:col-span-2 flex gap-2 flex-wrap">
            <Btn
              variant="primary"
              size="sm"
              type="submit"
              disabled={!encryptionReady || !apiKey.trim() || !!busy}
            >
              {busy === 'save'
                ? t('aikeys.saving')
                : row.hasKey
                  ? t('aikeys.replace')
                  : t('aikeys.save')}
            </Btn>
            {row.hasKey && (
              <>
                <Btn
                  variant="outline"
                  size="sm"
                  disabled={!modelChanged || !!busy}
                  onClick={() => void saveModel()}
                >
                  {t('aikeys.save_model')}
                </Btn>
                <Btn variant="ghost" size="sm" disabled={!!busy} onClick={() => void loadModels()}>
                  {t('aikeys.load_models')}
                </Btn>
              </>
            )}
          </div>
        </form>
      )}
    </Card>
  );
}
