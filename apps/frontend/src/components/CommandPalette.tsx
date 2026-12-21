// Command palette (⌘K) — busca global do workspace + navegação rápida.
//   • Navegação: pula pras seções (resolvido no client, filtra por label).
//   • Servidores + contas/domínios: vêm de /api/search (debounced 200ms).
// Teclado: ↑/↓ move, Enter abre, Esc fecha. Mouse: hover destaca, clique abre.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { I } from '@/components/icons';
import { api, type SearchResults } from '@/lib/api';
import type { Route } from '@/lib/router';
import { IS_SELF_HOSTED } from '@/lib/selfHosted';

interface FlatItem {
  key: string;
  kind: 'nav' | 'server' | 'account';
  label: string;
  sub?: string;
  route: Route;
}

export function CommandPalette({
  open,
  onClose,
  onNavigate,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (r: Route) => void;
}) {
  const { t } = useTranslation('dashboard');
  const [q, setQ] = useState('');
  const [results, setResults] = useState<SearchResults>({ servers: [], accounts: [] });
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const seqRef = useRef(0);

  const navItems = useMemo(
    () =>
      [
        // Self-hosted: sem paywall — item de billing não existe.
        ...(IS_SELF_HOSTED ? [] : [{ label: t('nav.billing'), route: { section: 'billing' } as Route }]),
        { label: t('nav.home'), route: { section: 'home' } as Route },
        { label: t('nav.servers'), route: { section: 'servers' } as Route },
        { label: t('nav.vulnerabilities'), route: { section: 'vulnerabilities' } as Route },
        { label: t('nav.security'), route: { section: 'security' } as Route },
        { label: t('nav.monitoring'), route: { section: 'monitoring' } as Route },
        { label: t('nav.alerts'), route: { section: 'alerts' } as Route },
        { label: t('nav.backups'), route: { section: 'backups' } as Route },
        { label: t('nav.settings'), route: { section: 'settings' } as Route },
        { label: t('nav.help'), route: { section: 'help' } as Route },
        { label: t('nav.roadmap'), route: { section: 'roadmap' } as Route },
        { label: t('nav.tickets', { defaultValue: 'Meus chamados' }), route: { section: 'tickets' } as Route },
      ],
    [t],
  );

  // Reset ao abrir + foco no input.
  useEffect(() => {
    if (!open) return;
    setQ('');
    setResults({ servers: [], accounts: [] });
    setActive(0);
    const id = setTimeout(() => inputRef.current?.focus(), 30);
    return () => clearTimeout(id);
  }, [open]);

  // Busca server-side com debounce + descarte de respostas stale (seq).
  useEffect(() => {
    if (!open) return;
    const term = q.trim();
    if (term.length < 2) {
      setResults({ servers: [], accounts: [] });
      setLoading(false);
      return;
    }
    setLoading(true);
    const mySeq = ++seqRef.current;
    const id = setTimeout(() => {
      api
        .search(term)
        .then((r) => {
          if (seqRef.current === mySeq) {
            setResults(r);
            setActive(0);
          }
        })
        .catch(() => undefined)
        .finally(() => {
          if (seqRef.current === mySeq) setLoading(false);
        });
    }, 200);
    return () => clearTimeout(id);
  }, [q, open]);

  const navMatches = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return navItems;
    return navItems.filter((n) => n.label.toLowerCase().includes(term));
  }, [q, navItems]);

  const flat: FlatItem[] = useMemo(() => {
    const items: FlatItem[] = [];
    for (const n of navMatches) {
      items.push({ key: `nav:${n.label}`, kind: 'nav', label: n.label, route: n.route });
    }
    for (const s of results.servers) {
      items.push({
        key: `srv:${s.id}`,
        kind: 'server',
        label: s.label,
        sub: s.hostname,
        route: { section: 'detail', serverId: s.id },
      });
    }
    for (const a of results.accounts) {
      items.push({
        key: `acc:${a.serverId}:${a.user}:${a.domain}`,
        kind: 'account',
        label: a.domain || a.user,
        sub: `${a.user} · ${a.serverLabel}`,
        route: { section: 'detail', serverId: a.serverId },
      });
    }
    return items;
  }, [navMatches, results]);

  useEffect(() => {
    if (active >= flat.length) setActive(Math.max(0, flat.length - 1));
  }, [flat.length, active]);

  if (!open) return null;

  const select = (item?: FlatItem) => {
    const it = item ?? flat[active];
    if (!it) return;
    onNavigate(it.route);
    onClose();
  };

  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(flat.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      select();
    }
  };

  // Índices globais por grupo (pra destacar o item ativo).
  let idx = 0;
  const navStart = idx;
  idx += navMatches.length;
  const srvStart = idx;
  idx += results.servers.length;
  const accStart = idx;

  const term = q.trim();
  const hasData = flat.length > 0;

  const renderRow = (item: FlatItem, i: number) => (
    <button
      key={item.key}
      type="button"
      onMouseEnter={() => setActive(i)}
      onClick={() => select(item)}
      className={
        'w-full flex items-center gap-2.5 px-3 py-2 text-left text-[13px] transition-colors ' +
        (i === active ? 'bg-[color:var(--accent-soft)] text-zinc-100' : 'text-zinc-300 hover:bg-white/[.03]')
      }
    >
      <span className="flex-1 min-w-0 truncate">{item.label}</span>
      {item.sub && (
        <span className="text-[11px] font-mono text-zinc-500 truncate max-w-[55%]">{item.sub}</span>
      )}
    </button>
  );

  const groupHeader = (label: string) => (
    <div className="px-3 pt-3 pb-1 text-[10.5px] font-mono uppercase tracking-wider text-zinc-500">
      {label}
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center pt-[12vh] px-4 bg-black/50 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('search.title')}
        className="w-full max-w-xl rounded-xl border hairline bg-zinc-950 shadow-2xl overflow-hidden"
      >
        <div className="flex items-center gap-2.5 px-3.5 h-12 border-b hairline">
          <I.Search size={16} className="text-zinc-500 shrink-0" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKey}
            placeholder={t('topbar.search_placeholder')}
            className="flex-1 bg-transparent outline-none text-[14px] text-zinc-100 placeholder:text-zinc-500"
          />
          {loading && <span className="text-[11px] font-mono text-zinc-500">…</span>}
          <kbd className="text-[10px] font-mono text-zinc-600 border hairline rounded px-1.5 py-0.5">
            esc
          </kbd>
        </div>

        <div className="max-h-[55vh] overflow-y-auto pb-2">
          {navMatches.length > 0 && (
            <>
              {groupHeader(t('search.group_nav'))}
              {navMatches.map((n, i) =>
                renderRow(
                  { key: `nav:${n.label}`, kind: 'nav', label: n.label, route: n.route },
                  navStart + i,
                ),
              )}
            </>
          )}
          {results.servers.length > 0 && (
            <>
              {groupHeader(t('search.group_servers'))}
              {results.servers.map((s, i) =>
                renderRow(
                  {
                    key: `srv:${s.id}`,
                    kind: 'server',
                    label: s.label,
                    sub: s.hostname,
                    route: { section: 'detail', serverId: s.id },
                  },
                  srvStart + i,
                ),
              )}
            </>
          )}
          {results.accounts.length > 0 && (
            <>
              {groupHeader(t('search.group_accounts'))}
              {results.accounts.map((a, i) =>
                renderRow(
                  {
                    key: `acc:${a.serverId}:${a.user}:${a.domain}`,
                    kind: 'account',
                    label: a.domain || a.user,
                    sub: `${a.user} · ${a.serverLabel}`,
                    route: { section: 'detail', serverId: a.serverId },
                  },
                  accStart + i,
                ),
              )}
            </>
          )}

          {!hasData && (
            <div className="px-3 py-8 text-center text-[12.5px] text-zinc-500">
              {term.length < 2 ? t('search.hint') : loading ? t('search.searching') : t('search.empty')}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
