// Área "Novidades" — changelog por versão (parse do CHANGELOG.md do
// release-please, servido por /api/changelog). Ao abrir, marca a versão mais
// recente como vista (limpa o badge de "novidade").

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type ChangelogEntry } from '@/lib/api';
import { Badge, Card } from '@/components/ui';
import { I } from '@/components/icons';

/** Tom do badge por tipo de grupo (Features/Fixes/etc.). */
function groupTone(title: string): 'ok' | 'accent' | 'neutral' {
  const t = title.toLowerCase();
  if (t.includes('feature') || t.includes('novidade')) return 'accent';
  if (t.includes('fix') || t.includes('correç')) return 'ok';
  return 'neutral';
}

export function WhatsNewScreen({
  lastSeenVersion,
  onSeen,
}: {
  lastSeenVersion?: string;
  onSeen: (version: string) => void;
}) {
  const { t } = useTranslation('common', { keyPrefix: 'changelog' });
  const [entries, setEntries] = useState<ChangelogEntry[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void api
      .getChangelog()
      .then((res) => {
        if (cancelled) return;
        setEntries(res.entries);
        // Marca a mais recente como vista (limpa o badge) se mudou.
        if (res.latest && res.latest !== lastSeenVersion) onSeen(res.latest);
      })
      .catch(() => !cancelled && setError(true));
    return () => {
      cancelled = true;
    };
    // onSeen/lastSeenVersion intencionalmente fora das deps: só marca no 1º load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="p-5 max-w-3xl mx-auto w-full">
      <div className="flex items-center gap-2 mb-5">
        <I.Sparkles size={18} className="text-[color:var(--accent)]" />
        <h1 className="text-[22px] font-medium tracking-tight">{t('title')}</h1>
      </div>

      {error && <Card className="p-5 text-[13px] text-zinc-400">{t('error')}</Card>}
      {!error && entries == null && (
        <div className="p-5 text-zinc-500 font-mono text-[12.5px]">{t('loading')}</div>
      )}
      {!error && entries != null && entries.length === 0 && (
        <Card className="p-6 text-center text-[13px] text-zinc-400">{t('empty')}</Card>
      )}

      <div className="space-y-4">
        {entries?.map((e, idx) => (
          <Card key={e.version} className="p-5">
            <div className="flex items-baseline justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2.5">
                <h2 className="text-[16px] font-semibold tracking-tight">v{e.version}</h2>
                {idx === 0 && (
                  <Badge tone="accent" mono>
                    {t('latest')}
                  </Badge>
                )}
              </div>
              {e.date && <span className="text-[12px] text-zinc-500 font-mono">{e.date}</span>}
            </div>

            <div className="mt-3 space-y-3">
              {e.groups.map((g) => (
                <div key={g.title}>
                  <div className="mb-1.5">
                    <Badge tone={groupTone(g.title)} mono>
                      {g.title}
                    </Badge>
                  </div>
                  <ul className="space-y-1">
                    {g.items.map((it, i) => (
                      <li key={i} className="text-[13px] text-zinc-300 leading-relaxed flex gap-2">
                        <span className="text-zinc-600 select-none">•</span>
                        <span>
                          {it.scope && (
                            <span className="font-mono text-[11.5px] text-[color:var(--accent)] mr-1">
                              {it.scope}:
                            </span>
                          )}
                          {it.text}
                          {it.commitUrl && (
                            <a
                              href={it.commitUrl}
                              target="_blank"
                              rel="noreferrer noopener"
                              className="ml-1.5 text-[11px] text-zinc-600 hover:text-zinc-400 font-mono"
                            >
                              ↗
                            </a>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>

            {e.url && (
              <a
                href={e.url}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-block mt-3 text-[12px] text-[color:var(--accent)] hover:underline"
              >
                {t('view_on_github')}
              </a>
            )}
          </Card>
        ))}
      </div>
    </div>
  );
}
