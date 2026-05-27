/**
 * Pequeno ícone "?" que linka pra seção correspondente da documentação.
 * Resolve a categoria via `categoryOfSection` (em `lib/helpRoutes`).
 * Quando o anchor não está mapeado, cai pro índice `/help`.
 */

import { categoryOfSection } from '@/lib/helpRoutes';

export function HelpLink({
  anchor,
  label = 'Ajuda',
}: {
  anchor: string;
  label?: string;
}) {
  const cat = categoryOfSection(anchor);
  const href = cat ? `/help/${cat}#${anchor}` : '/help';
  return (
    <a
      href={href}
      onClick={(e) => {
        e.preventDefault();
        window.history.pushState({}, '', href);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }}
      title={`${label} — abre a seção #${anchor} da documentação`}
      className="inline-flex items-center justify-center w-5 h-5 rounded-full border hairline text-zinc-500 hover:text-zinc-100 hover:border-zinc-400 transition-colors text-[11px] font-mono"
      aria-label={label}
    >
      ?
    </a>
  );
}
