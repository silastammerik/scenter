/**
 * Roadmap público — board kanban votável. Qualquer usuário logado vê as 4
 * colunas (Em análise → Planejado → Em desenvolvimento → Concluído), vota nos
 * itens e sugere novas features. Sugestão entra como `pending`: o AUTOR já vê
 * o próprio card ("aguardando aprovação", privado) e só vira público após o
 * admin aprovar. O conteúdo (título/descrição) é traduzido por IA na aprovação
 * e exibido no idioma da interface de cada usuário (com fallback ao original).
 */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { I } from '@/components/icons';
import { Card, Btn } from '@/components/ui';
import { Modal } from '@/components/Modal';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { useToast } from '@/components/Toast';
import {
  ROADMAP_BOARD_STATUSES,
  type RoadmapItemDTO,
  type RoadmapStatus,
  type RoadmapCapabilitiesDTO,
} from '@repo/types';

/** Cor do "dot" de cada coluna (status do board). */
const COLUMN_DOT: Record<string, string> = {
  analyzing: '#888780',
  planned: '#378ADD',
  in_progress: '#BA7517',
  done: '#1D9E75',
};

/** Status que o admin pode escolher ao mover/editar um card. */
const ADMIN_STATUSES: RoadmapStatus[] = [
  'analyzing',
  'planned',
  'in_progress',
  'done',
  'declined',
];

const VOTABLE = new Set<RoadmapStatus>(['analyzing', 'planned', 'in_progress']);

const inputCls =
  'w-full rounded-md border hairline bg-[#070709] text-zinc-100 px-3 py-2 text-[13px] outline-none focus:ring-1 focus:ring-amber-500/40';

function statusLabel(t: TFunction, s: RoadmapStatus): string {
  return t(`status.${s}`, { defaultValue: s });
}

/** Resolve título/descrição no idioma ativo, com fallback ao original. */
function resolveContent(
  item: RoadmapItemDTO,
  locale: string,
): { title: string; description: string | null } {
  const tr =
    item.translations?.[locale] ??
    (item.sourceLocale ? item.translations?.[item.sourceLocale] : undefined);
  return {
    title: tr?.title || item.title,
    description: tr?.description ?? item.description,
  };
}

export function RoadmapScreen() {
  const { t, i18n } = useTranslation('roadmap');
  const { user } = useAuth();
  const toast = useToast();
  const isAdmin = user?.role === 'admin';
  const locale = i18n.language;

  const [items, setItems] = useState<RoadmapItemDTO[] | null>(null);
  const [pending, setPending] = useState<RoadmapItemDTO[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [editing, setEditing] = useState<RoadmapItemDTO | null>(null);
  // Itens com voto em voo — trava cliques concorrentes no mesmo card.
  const [pendingVotes, setPendingVotes] = useState<Set<string>>(new Set());
  // O que a IA habilita (toggle do admin + IA ativa) — decide quais botões mostrar.
  const [caps, setCaps] = useState<RoadmapCapabilitiesDTO>({ aiDescribe: false, aiTranslate: false });

  const reload = async () => {
    try {
      const [board, queue] = await Promise.all([
        api.listRoadmap(),
        isAdmin ? api.listRoadmapPending() : Promise.resolve<RoadmapItemDTO[]>([]),
      ]);
      setItems(board);
      setPending(queue);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin]);

  useEffect(() => {
    void api.getRoadmapCapabilities().then(setCaps).catch(() => undefined);
  }, []);

  // Substitui um item no board sem recarregar tudo (usado no voto — snappy).
  const replaceItem = (updated: RoadmapItemDTO) => {
    setItems((prev) => (prev ? prev.map((i) => (i.id === updated.id ? updated : i)) : prev));
  };

  const toggleVote = async (item: RoadmapItemDTO) => {
    if (pendingVotes.has(item.id)) return; // já tem voto em voo neste card
    setPendingVotes((prev) => new Set(prev).add(item.id));
    try {
      const updated = item.votedByMe
        ? await api.unvoteRoadmapItem(item.id)
        : await api.voteRoadmapItem(item.id);
      replaceItem(updated);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setPendingVotes((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
    }
  };

  const moveItem = async (item: RoadmapItemDTO, status: RoadmapStatus) => {
    try {
      await api.updateRoadmapItem(item.id, { status });
      await reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const removeItem = async (item: RoadmapItemDTO) => {
    if (!window.confirm(t('admin.delete_confirm'))) return;
    try {
      await api.deleteRoadmapItem(item.id);
      toast.success(t('admin.deleted'));
      await reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const moderate = async (item: RoadmapItemDTO, status: 'analyzing' | 'declined') => {
    try {
      await api.updateRoadmapItem(item.id, { status });
      toast.success(status === 'analyzing' ? t('moderation.approved') : t('moderation.declined'));
      await reload();
      // Ao aprovar, traduz pros 3 idiomas (melhor-esforço). Se a IA estiver
      // desligada, o card simplesmente fica no idioma original.
      if (status === 'analyzing') {
        try {
          await api.translateRoadmapItem(item.id);
          await reload();
        } catch {
          /* IA indisponível — segue sem tradução */
        }
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const total = items?.length ?? 0;
  const pendingMine = items?.filter((i) => i.status === 'pending') ?? [];

  return (
    <div className="p-5 max-w-6xl mx-auto w-full">
      <div className="mb-5 flex items-start justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-medium tracking-tight">{t('title')}</h1>
          <p className="text-[13px] text-zinc-500 mt-1 max-w-2xl">{t('subtitle')}</p>
        </div>
        <Btn variant="primary" size="md" onClick={() => setSuggesting(true)}>
          <I.Plus size={14} /> {t('suggest_btn')}
        </Btn>
      </div>

      {error && <Card className="p-4 text-[12.5px] text-rose-300 mb-4">{error}</Card>}

      {isAdmin && pending.length > 0 && (
        <ModerationStrip
          t={t}
          pending={pending}
          onApprove={(it) => void moderate(it, 'analyzing')}
          onDecline={(it) => void moderate(it, 'declined')}
        />
      )}

      {items === null && !error && (
        <div className="text-[12.5px] text-zinc-500 py-12 text-center">{t('loading')}</div>
      )}

      {items !== null && total === 0 && (
        <Card className="p-10 text-center">
          <I.Map size={28} className="text-zinc-600 mx-auto mb-2" />
          <p className="text-[13px] text-zinc-400">{t('empty')}</p>
        </Card>
      )}

      {items !== null && total > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          {ROADMAP_BOARD_STATUSES.map((status) => {
            // A 1ª coluna ("Em análise") também mostra os pending do próprio
            // usuário (cards privados aguardando aprovação), no topo.
            const colItems =
              status === 'analyzing'
                ? [...pendingMine, ...items.filter((i) => i.status === 'analyzing')]
                : items.filter((i) => i.status === status);
            return (
              <section key={status} className="min-w-0">
                <div className="flex items-center gap-2 mb-2.5 pb-2 border-b hairline">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ background: COLUMN_DOT[status] }}
                  />
                  <span className="text-[12.5px] font-medium text-zinc-200">
                    {t(`col.${status}`)}
                  </span>
                  <span className="ml-auto text-[11px] font-mono text-zinc-500">
                    {colItems.length}
                  </span>
                </div>
                <div className="space-y-2.5">
                  {colItems.length === 0 && (
                    <p className="text-[11.5px] text-zinc-600 px-1 py-2">{t('col_empty')}</p>
                  )}
                  {colItems.map((item) => (
                    <RoadmapCard
                      key={item.id}
                      t={t}
                      item={item}
                      locale={locale}
                      isAdmin={isAdmin}
                      voting={pendingVotes.has(item.id)}
                      onVote={() => void toggleVote(item)}
                      onMove={(s) => void moveItem(item, s)}
                      onEdit={() => setEditing(item)}
                      onDelete={() => void removeItem(item)}
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {suggesting && (
        <SuggestModal
          t={t}
          locale={locale}
          aiDescribe={caps.aiDescribe}
          onClose={() => setSuggesting(false)}
          onCreated={() => {
            setSuggesting(false);
            toast.success(t('form.created'));
            void reload();
          }}
        />
      )}

      {editing && (
        <EditModal
          t={t}
          item={editing}
          aiTranslate={caps.aiTranslate}
          onClose={() => setEditing(null)}
          onReload={() => void reload()}
          onSaved={() => {
            setEditing(null);
            toast.success(t('admin.updated'));
            void reload();
          }}
        />
      )}
    </div>
  );
}

// ── Card de um item ────────────────────────────────────────────────────
function RoadmapCard({
  t,
  item,
  locale,
  isAdmin,
  voting,
  onVote,
  onMove,
  onEdit,
  onDelete,
}: {
  t: TFunction;
  item: RoadmapItemDTO;
  locale: string;
  isAdmin: boolean;
  voting: boolean;
  onVote: () => void;
  onMove: (s: RoadmapStatus) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const isPending = item.status === 'pending';
  const votable = VOTABLE.has(item.status);
  const { title, description } = resolveContent(item, locale);
  return (
    <div
      className={`rounded-lg border p-3 ${
        isPending ? 'border-dashed border-zinc-600/70 bg-white/[.015]' : 'hairline bg-white/[.02]'
      }`}
    >
      <div className="flex items-start gap-2.5">
        {/* Card pending é privado e ainda sem votos relevantes (só o auto-voto
            do autor) — não mostra a caixa de voto pra não confundir. */}
        {!isPending && (
          <VoteButton t={t} item={item} votable={votable} voting={voting} onVote={onVote} />
        )}
        <div className="min-w-0 flex-1">
          {isPending && (
            <span className="inline-flex items-center gap-1 text-[10px] text-[color:var(--accent)] bg-[color:var(--accent-soft)] rounded px-1.5 py-0.5 mb-1.5">
              <I.Lock size={10} /> {t('pending_badge')}
            </span>
          )}
          <p className="text-[13px] font-medium text-zinc-100 leading-snug break-words">{title}</p>
          {description && (
            <p className="text-[11.5px] text-zinc-500 mt-1 leading-relaxed break-words">
              {description}
            </p>
          )}
          {item.adminNote && (
            <div className="mt-2 text-[11px] text-zinc-400 bg-white/[.03] rounded-md px-2 py-1.5 leading-snug flex items-start gap-1.5">
              <I.Sparkles size={12} className="text-[color:var(--accent)] shrink-0 mt-0.5" />
              <span className="break-words">{item.adminNote}</span>
            </div>
          )}
        </div>
      </div>

      {isAdmin && !isPending && (
        <div className="mt-2.5 pt-2 border-t hairline flex items-center gap-1.5">
          <select
            value={item.status}
            onChange={(e) => onMove(e.target.value as RoadmapStatus)}
            aria-label={t('admin.move_label')}
            className="flex-1 min-w-0 rounded-md border hairline bg-[#070709] text-zinc-300 px-1.5 py-1 text-[11px] outline-none focus:ring-1 focus:ring-amber-500/40"
          >
            {ADMIN_STATUSES.map((s) => (
              <option key={s} value={s}>
                {statusLabel(t, s)}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={onEdit}
            aria-label={t('admin.edit')}
            title={t('admin.edit')}
            className="shrink-0 h-6 w-6 grid place-items-center rounded text-zinc-500 hover:text-zinc-200 hover:bg-white/[.05]"
          >
            <I.Pencil size={13} />
          </button>
          <button
            type="button"
            onClick={onDelete}
            aria-label={t('admin.delete')}
            title={t('admin.delete')}
            className="shrink-0 h-6 w-6 grid place-items-center rounded text-zinc-500 hover:text-rose-300 hover:bg-rose-500/10"
          >
            <I.Trash size={13} />
          </button>
        </div>
      )}
    </div>
  );
}

// ── Botão de voto (chevron-up + contagem) ──────────────────────────────
function VoteButton({
  t,
  item,
  votable,
  voting,
  onVote,
}: {
  t: TFunction;
  item: RoadmapItemDTO;
  votable: boolean;
  voting: boolean;
  onVote: () => void;
}) {
  const countLabel = t('votes', { count: item.voteCount });
  const actionLabel = item.votedByMe ? t('unvote_aria') : t('vote_aria');
  const base =
    'shrink-0 w-11 flex flex-col items-center justify-center rounded-md border py-1.5 transition-colors';
  if (!votable) {
    // Não-interativo: role="img" + aria-label garantem que a contagem seja
    // anunciada por leitores de tela (title sozinho não é confiável).
    return (
      <div className={`${base} hairline text-zinc-500`} role="img" aria-label={countLabel}>
        <I.ChevronU size={14} aria-hidden />
        <span className="text-[12px] font-mono mt-0.5 tabnum" aria-hidden>
          {item.voteCount}
        </span>
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={onVote}
      disabled={voting}
      aria-label={`${actionLabel} · ${countLabel}`}
      aria-pressed={item.votedByMe}
      aria-busy={voting}
      title={countLabel}
      style={
        item.votedByMe
          ? { background: 'var(--accent-soft)', borderColor: 'var(--accent)', color: 'var(--accent)' }
          : undefined
      }
      className={`${base} ${voting ? 'opacity-60' : ''} ${
        item.votedByMe ? '' : 'hairline text-zinc-400 hover:text-zinc-100 hover:bg-white/[.05]'
      }`}
    >
      <I.ChevronU size={14} aria-hidden />
      <span className="text-[12px] font-mono mt-0.5 tabnum" aria-hidden>
        {item.voteCount}
      </span>
    </button>
  );
}

// ── Modal: sugerir uma feature ─────────────────────────────────────────
function SuggestModal({
  t,
  locale,
  aiDescribe,
  onClose,
  onCreated,
}: {
  t: TFunction;
  locale: string;
  aiDescribe: boolean;
  onClose: () => void;
  onCreated: () => void;
}) {
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [describing, setDescribing] = useState(false);
  const canSubmit = useMemo(() => title.trim().length >= 3 && !submitting, [title, submitting]);

  // Gera a descrição a partir do título via IA e preenche o campo.
  const describe = async () => {
    if (title.trim().length < 3 || describing) return;
    setDescribing(true);
    try {
      const r = await api.describeRoadmap(title.trim(), locale);
      setDescription(r.description);
    } catch (err) {
      const status = (err as { status?: number }).status;
      toast.error(
        status === 409 ? t('describe.unavailable') : err instanceof Error ? err.message : String(err),
      );
    } finally {
      setDescribing(false);
    }
  };

  const submit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      await api.createRoadmapItem({
        title: title.trim(),
        description: description.trim() || undefined,
        sourceLocale: locale,
      });
      onCreated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      setSubmitting(false);
    }
  };

  return (
    <Modal title={t('form.title')} onClose={onClose}>
      <div className="space-y-3">
        <label className="block">
          <span className="block text-[11.5px] text-zinc-400 mb-1">{t('form.field_title')}</span>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={120}
            placeholder={t('form.field_title_ph')}
            className={inputCls}
          />
        </label>
        <div className="block">
          <div className="flex items-center justify-between mb-1">
            <span className="text-[11.5px] text-zinc-400">{t('form.field_description')}</span>
            {aiDescribe && (
              <button
                type="button"
                onClick={() => void describe()}
                disabled={title.trim().length < 3 || describing}
                title={title.trim().length < 3 ? t('describe.need_title') : undefined}
                className="inline-flex items-center gap-1 text-[11px] text-[color:var(--accent)] hover:underline disabled:text-zinc-600 disabled:no-underline disabled:cursor-default"
              >
                <I.Sparkles size={12} /> {describing ? t('describe.running') : t('describe.btn')}
              </button>
            )}
          </div>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={5}
            maxLength={2000}
            placeholder={t('form.field_description_ph')}
            className={`${inputCls} resize-y`}
          />
        </div>
        <div className="flex items-center justify-end gap-2 pt-1">
          <Btn variant="ghost" onClick={onClose} disabled={submitting}>
            {t('form.cancel')}
          </Btn>
          <Btn variant="primary" onClick={() => void submit()} disabled={!canSubmit}>
            {submitting ? t('form.submitting') : t('form.submit')}
          </Btn>
        </div>
      </div>
    </Modal>
  );
}

// ── Modal: editar item (admin) ─────────────────────────────────────────
function EditModal({
  t,
  item,
  aiTranslate,
  onClose,
  onSaved,
  onReload,
}: {
  t: TFunction;
  item: RoadmapItemDTO;
  aiTranslate: boolean;
  onClose: () => void;
  onSaved: () => void;
  onReload: () => void;
}) {
  const toast = useToast();
  const [title, setTitle] = useState(item.title);
  const [description, setDescription] = useState(item.description ?? '');
  const [adminNote, setAdminNote] = useState(item.adminNote ?? '');
  const [status, setStatus] = useState<RoadmapStatus>(item.status);
  const [saving, setSaving] = useState(false);
  const [translating, setTranslating] = useState(false);
  const canSave = title.trim().length >= 3 && !saving;

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      await api.updateRoadmapItem(item.id, {
        title: title.trim(),
        description: description.trim() ? description.trim() : null,
        adminNote: adminNote.trim() ? adminNote.trim() : null,
        status,
      });
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  };

  // (Re)gera as traduções do texto atual via IA. Salve antes pra traduzir o
  // conteúdo editado — este botão usa o que já está persistido no item.
  const translate = async () => {
    setTranslating(true);
    try {
      await api.translateRoadmapItem(item.id);
      toast.success(t('translate.done'));
      onReload();
    } catch (err) {
      // 409 = IA não configurada → mensagem localizada (o back manda em pt).
      const status = (err as { status?: number }).status;
      toast.error(
        status === 409 ? t('translate.unavailable') : err instanceof Error ? err.message : String(err),
      );
    } finally {
      setTranslating(false);
    }
  };

  return (
    <Modal title={t('admin.edit_title')} onClose={onClose}>
      <div className="space-y-3">
        <label className="block">
          <span className="block text-[11.5px] text-zinc-400 mb-1">{t('form.field_title')}</span>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={120}
            className={inputCls}
          />
        </label>
        <label className="block">
          <span className="block text-[11.5px] text-zinc-400 mb-1">
            {t('form.field_description')}
          </span>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={4}
            maxLength={2000}
            className={`${inputCls} resize-y`}
          />
        </label>
        <label className="block">
          <span className="block text-[11.5px] text-zinc-400 mb-1">
            {t('admin.field_admin_note')}
          </span>
          <input
            type="text"
            value={adminNote}
            onChange={(e) => setAdminNote(e.target.value)}
            maxLength={2000}
            placeholder={t('admin.field_admin_note_ph')}
            className={inputCls}
          />
        </label>
        <label className="block">
          <span className="block text-[11.5px] text-zinc-400 mb-1">{t('admin.field_status')}</span>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as RoadmapStatus)}
            className={inputCls}
          >
            {ADMIN_STATUSES.map((s) => (
              <option key={s} value={s}>
                {statusLabel(t, s)}
              </option>
            ))}
          </select>
        </label>
        {aiTranslate && (
          <p className="text-[10.5px] text-zinc-600 -mt-1">{t('translate.hint')}</p>
        )}
        <div className="flex items-center justify-between gap-2 pt-1">
          {aiTranslate ? (
            <Btn variant="soft" onClick={() => void translate()} disabled={translating || saving}>
              <I.Sparkles size={13} /> {translating ? t('translate.running') : t('translate.btn')}
            </Btn>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <Btn variant="ghost" onClick={onClose} disabled={saving}>
              {t('form.cancel')}
            </Btn>
            <Btn variant="primary" onClick={() => void save()} disabled={!canSave}>
              {saving ? t('admin.saving') : t('admin.save')}
            </Btn>
          </div>
        </div>
      </div>
    </Modal>
  );
}

// ── Faixa de moderação (admin) ─────────────────────────────────────────
function ModerationStrip({
  t,
  pending,
  onApprove,
  onDecline,
}: {
  t: TFunction;
  pending: RoadmapItemDTO[];
  onApprove: (it: RoadmapItemDTO) => void;
  onDecline: (it: RoadmapItemDTO) => void;
}) {
  return (
    <div className="mb-5 rounded-lg border border-[color:var(--accent)]/30 bg-[color:var(--accent-soft)] p-3">
      <div className="flex items-center gap-2 text-[12px] text-[color:var(--accent)] font-medium mb-2.5">
        <I.Lock size={14} />
        <span>{t('moderation.title')}</span>
        <span className="text-zinc-500">·</span>
        <span className="text-zinc-400 font-normal">
          {t('moderation.badge', { count: pending.length })}
        </span>
      </div>
      <p className="text-[11.5px] text-zinc-500 mb-2.5">{t('moderation.desc')}</p>
      <div className="space-y-2">
        {pending.map((it) => (
          <div
            key={it.id}
            className="flex items-center gap-3 rounded-md border hairline bg-white/[.02] px-3 py-2"
          >
            <div className="min-w-0 flex-1">
              <p className="text-[12.5px] text-zinc-100 truncate">{it.title}</p>
              {it.authorName && (
                <p className="text-[10.5px] text-zinc-600">
                  {t('suggested_by', { name: it.authorName })}
                </p>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Btn size="sm" variant="soft" onClick={() => onApprove(it)}>
                <I.Check size={12} /> {t('moderation.approve')}
              </Btn>
              <Btn size="sm" variant="danger" onClick={() => onDecline(it)}>
                {t('moderation.decline')}
              </Btn>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
