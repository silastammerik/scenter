/**
 * Administração → Logs de Email.
 *
 * Tabela dos últimos N envios SMTP com:
 *   • Filtros (kind, recipient, uuid, ok/fail)
 *   • Reload manual
 *   • Drawer lateral com response cru do provider (debug)
 *
 * Usa o endpoint admin `GET /api/admin/email-logs` que já existe.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EmailLogDTO, EmailLogsQuery } from '@repo/types';
import { api } from '@/lib/api';
import { I } from '@/components/icons';

type StatusFilter = 'all' | 'ok' | 'fail';

const REFRESH_MS = 15_000;
const PAGE_SIZE = 200;

export function EmailLogsScreen() {
  const [rows, setRows] = useState<EmailLogDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);

  // Filtros
  const [kind, setKind] = useState('');
  const [recipient, setRecipient] = useState('');
  const [uuid, setUuid] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');

  // Drawer
  const [selected, setSelected] = useState<EmailLogDTO | null>(null);

  const buildQuery = useCallback((): EmailLogsQuery => {
    const q: EmailLogsQuery = { limit: PAGE_SIZE };
    if (kind.trim()) q.kind = kind.trim();
    if (recipient.trim()) q.recipient = recipient.trim();
    if (uuid.trim()) q.uuid = uuid.trim();
    if (status === 'ok') q.okOnly = true;
    if (status === 'fail') q.failOnly = true;
    return q;
  }, [kind, recipient, uuid, status]);

  const reload = useCallback(
    async (silent?: boolean) => {
      if (!silent) setLoading(true);
      try {
        const data = await api.adminEmailLogs(buildQuery());
        setRows(data);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [buildQuery],
  );

  // Reload em mount e quando filtros mudam (debounced 300ms via timeout).
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  useEffect(() => {
    const t = window.setTimeout(() => void reloadRef.current(false), 300);
    return () => window.clearTimeout(t);
  }, [kind, recipient, uuid, status]);

  // Auto-refresh silencioso a cada 15s.
  useEffect(() => {
    if (!autoRefresh) return;
    const t = window.setInterval(() => void reloadRef.current(true), REFRESH_MS);
    return () => window.clearInterval(t);
  }, [autoRefresh]);

  const totals = useMemo(() => {
    if (!rows) return null;
    let ok = 0;
    let fail = 0;
    for (const r of rows) (r.ok ? ok++ : fail++);
    return { total: rows.length, ok, fail };
  }, [rows]);

  return (
    <div className="p-5 space-y-4 max-w-[1400px]">
      <div className="flex items-end justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-[22px] font-medium tracking-tight">Logs de Email</h1>
          <p className="text-[13px] text-zinc-500 mt-0.5">
            Auditoria de envios SMTP · response cru do provider + UUID que vai no rodapé do email.
          </p>
        </div>
        <div className="flex items-center gap-2 text-[12px] font-mono text-zinc-500">
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="accent-[color:var(--accent)]"
            />
            auto-refresh 15s
          </label>
          <button
            type="button"
            onClick={() => void reload()}
            disabled={loading}
            className="inline-flex items-center gap-1 px-2 py-1 rounded border hairline bg-white/[.02] hover:bg-white/[.05] text-zinc-300 disabled:opacity-50"
          >
            <I.Refresh size={11} className={loading ? 'animate-spin' : ''} /> recarregar
          </button>
        </div>
      </div>

      {/* Filtros */}
      <div className="rounded-md border hairline bg-white/[.015] p-3 grid grid-cols-1 md:grid-cols-4 gap-2">
        <FilterInput
          label="kind"
          placeholder="signup-verification, smtp-test…"
          value={kind}
          onChange={setKind}
        />
        <FilterInput
          label="destinatário"
          placeholder="contém…"
          value={recipient}
          onChange={setRecipient}
        />
        <FilterInput label="uuid" placeholder="match exato" value={uuid} onChange={setUuid} />
        <div>
          <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1 font-mono">status</div>
          <div className="flex gap-1">
            {(['all', 'ok', 'fail'] as StatusFilter[]).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatus(s)}
                className={`flex-1 h-8 rounded text-[11.5px] font-mono transition-colors ${
                  status === s
                    ? s === 'fail'
                      ? 'bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30'
                      : s === 'ok'
                        ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                        : 'bg-white/[.06] text-zinc-200 ring-1 ring-white/[.1]'
                    : 'text-zinc-500 hover:text-zinc-300 hover:bg-white/[.03]'
                }`}
              >
                {s === 'all' ? 'todos' : s}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Stats */}
      {totals && (
        <div className="flex items-center gap-4 text-[12px] font-mono text-zinc-500">
          <span>
            total <span className="text-zinc-200">{totals.total}</span>
          </span>
          <span className="text-zinc-700">·</span>
          <span>
            ok <span className="text-emerald-300">{totals.ok}</span>
          </span>
          <span className="text-zinc-700">·</span>
          <span>
            fail <span className="text-rose-300">{totals.fail}</span>
          </span>
        </div>
      )}

      {error && (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
          {error}
        </div>
      )}

      {/* Tabela */}
      <div className="rounded-xl border hairline overflow-hidden">
        <div className="overflow-auto">
          <table className="w-full text-[12.5px]">
            <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
              <tr>
                <th className="text-left font-medium px-3 py-2.5 border-b hairline w-[170px]">enviado</th>
                <th className="text-left font-medium px-3 py-2.5 border-b hairline w-[60px]">status</th>
                <th className="text-left font-medium px-3 py-2.5 border-b hairline w-[150px]">kind</th>
                <th className="text-left font-medium px-3 py-2.5 border-b hairline">destinatário</th>
                <th className="text-left font-medium px-3 py-2.5 border-b hairline">assunto</th>
                <th className="text-left font-medium px-3 py-2.5 border-b hairline w-[70px]">HTTP</th>
                <th className="text-right font-medium px-3 py-2.5 border-b hairline w-[70px]">latência</th>
              </tr>
            </thead>
            <tbody>
              {rows == null && (
                <tr>
                  <td colSpan={7} className="px-3 py-10 text-center text-zinc-500 font-mono text-[12px]">
                    carregando…
                  </td>
                </tr>
              )}
              {rows && rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-3 py-10 text-center text-zinc-500 font-mono text-[12px]">
                    nenhum log encontrado pra esse filtro.
                  </td>
                </tr>
              )}
              {rows?.map((r) => (
                <tr
                  key={r.uuid}
                  onClick={() => setSelected(r)}
                  className="border-b hairline last:border-b-0 hover:bg-white/[.025] cursor-pointer"
                >
                  <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-400">
                    {formatTs(r.sentAt)}
                  </td>
                  <td className="px-3 py-2">
                    {r.ok ? (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30 font-mono uppercase tracking-wider">
                        ok
                      </span>
                    ) : (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30 font-mono uppercase tracking-wider">
                        fail
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-300 truncate max-w-[150px]">
                    {r.kind}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-200 truncate max-w-[220px]">
                    {r.recipient}
                  </td>
                  <td className="px-3 py-2 text-[12px] text-zinc-300 truncate max-w-[400px]">
                    {r.subject}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-400">
                    {r.providerHttpStatus ?? '—'}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-400 text-right tabnum">
                    {r.latencyMs}ms
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {selected && <DetailDrawer row={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}

function FilterInput({
  label,
  placeholder,
  value,
  onChange,
}: {
  label: string;
  placeholder?: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1 font-mono">{label}</div>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full h-8 rounded border hairline bg-black/20 px-2 text-[12px] font-mono text-zinc-100 ring-accent"
      />
    </div>
  );
}

function DetailDrawer({ row, onClose }: { row: EmailLogDTO; onClose: () => void }) {
  // ESC fecha o drawer — comportamento natural.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const prettyResponse = useMemo(() => {
    if (!row.providerResponse) return null;
    try {
      return JSON.stringify(JSON.parse(row.providerResponse), null, 2);
    } catch {
      return row.providerResponse;
    }
  }, [row.providerResponse]);

  return (
    <div className="fixed inset-0 z-40">
      <button
        type="button"
        aria-label="Fechar"
        onClick={onClose}
        className="absolute inset-0 bg-black/50 backdrop-blur-sm"
      />
      <div className="absolute right-0 top-0 h-full w-[520px] max-w-full bg-zinc-950 border-l hairline overflow-auto nice-scroll shadow-2xl">
        <div className="sticky top-0 z-10 border-b hairline bg-zinc-950 px-5 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            {row.ok ? (
              <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30 font-mono uppercase tracking-wider">
                ok
              </span>
            ) : (
              <span className="text-[10px] px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30 font-mono uppercase tracking-wider">
                fail
              </span>
            )}
            <span className="text-[13px] font-medium">{row.kind}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-zinc-500 hover:text-zinc-200 transition-colors"
            aria-label="Fechar"
          >
            <I.X size={14} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <DetailRow k="UUID" v={row.uuid} mono copyable />
          <DetailRow k="Enviado" v={formatTsFull(row.sentAt)} mono />
          <DetailRow k="Destinatário" v={row.recipient} mono copyable />
          <DetailRow k="Assunto" v={row.subject} />
          <DetailRow k="Latência" v={`${row.latencyMs} ms`} mono />
          <DetailRow k="HTTP status" v={row.providerHttpStatus?.toString() ?? '—'} mono />
          <DetailRow k="Message ID" v={row.providerMessageId ?? '—'} mono copyable />
          <DetailRow k="IP origem" v={row.sourceIp ?? '—'} mono />
          <DetailRow k="Workspace" v={row.workspaceId?.toString() ?? '—'} mono />

          {prettyResponse && (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1 font-mono flex items-center justify-between">
                <span>response do provider</span>
                <button
                  type="button"
                  onClick={() => void navigator.clipboard.writeText(prettyResponse)}
                  className="text-zinc-500 hover:text-zinc-200"
                  title="Copiar"
                >
                  <I.Copy size={10} />
                </button>
              </div>
              <pre className="rounded border hairline bg-black/30 p-3 text-[11px] font-mono text-zinc-300 whitespace-pre-wrap break-all max-h-[400px] overflow-auto">
                {prettyResponse}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function DetailRow({
  k,
  v,
  mono,
  copyable,
}: {
  k: string;
  v: string;
  mono?: boolean;
  copyable?: boolean;
}) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1 font-mono flex items-center justify-between">
        <span>{k}</span>
        {copyable && v !== '—' && (
          <button
            type="button"
            onClick={() => void navigator.clipboard.writeText(v)}
            className="text-zinc-500 hover:text-zinc-200"
            title="Copiar"
          >
            <I.Copy size={10} />
          </button>
        )}
      </div>
      <div
        className={`text-[12.5px] text-zinc-200 break-all ${mono ? 'font-mono text-[12px]' : ''}`}
      >
        {v}
      </div>
    </div>
  );
}

function formatTs(iso: string): string {
  const d = new Date(iso);
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(d);
}

function formatTsFull(iso: string): string {
  const d = new Date(iso);
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(d) + ' BRT';
}
