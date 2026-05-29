/**
 * Dropdown de troca de idioma.
 *
 * Quando o usuário escolhe um locale:
 *   1. Persiste em localStorage (sobrevive logout/incógnito? não — é por device).
 *   2. Faz `i18n.changeLanguage(locale)` — re-renderiza componentes com `useTranslation`.
 *   3. Atualiza `<html lang>` e tags hreflang/canonical no <head>.
 *   4. Reescreve a URL pra novo prefixo via `replaceState` (não cria entrada no history).
 *   5. Se houver user logado, faz PATCH em /me/preferences (fire-and-forget).
 *   6. Atualiza `activeLocale` do router pra buildPath gerar URLs novas.
 *
 * Visual minimalista — replica padrão do `Btn variant="ghost"`. Fica no topo
 * direito da topbar (ainda não plugado em Phase 0).
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  applyHtmlLang,
  applyHreflangTags,
  buildLocalePath,
  localeFromPath,
  LOCALE_LABELS,
  LOCALES,
  persistLocale,
  type Locale,
} from '@/lib/locale';
import { setActiveLocale } from '@/lib/router';
import { api } from '@/lib/api';
import { getStoredToken } from '@/lib/auth';
import { hasAppNamespaces, loadAppNamespaces } from '@/i18n';

export function LanguageSwitcher() {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const current = i18n.language as Locale;

  // Click fora fecha — comportamento padrão de dropdown.
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (!containerRef.current) return;
      if (!containerRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [open]);

  const change = async (next: Locale) => {
    if (next === current) {
      setOpen(false);
      return;
    }
    setOpen(false);
    // Se já estamos no app (namespaces pesados carregados pro locale atual),
    // pré-carrega os do novo locale ANTES de trocar — evita flash de keys cruas.
    // Na landing (sem app ns carregado), pula — não baixa o bundle do app à toa.
    if (hasAppNamespaces(current)) {
      await loadAppNamespaces(next);
    }
    await i18n.changeLanguage(next);
    persistLocale(next);
    setActiveLocale(next);
    applyHtmlLang(next);

    // Reescreve a URL atual mantendo a rota interna — só troca o prefixo.
    if (typeof location !== 'undefined') {
      const { rest } = localeFromPath(location.pathname);
      const newPath = buildLocalePath(next, rest);
      if (location.pathname !== newPath) {
        history.replaceState(null, '', newPath);
      }
      applyHreflangTags(next, rest);
    }

    // Sync server-side pra outros devices pegarem (fire-and-forget).
    if (getStoredToken()) {
      void api.updatePreferences({ locale: next }).catch(() => undefined);
    }
  };

  const label = LOCALE_LABELS[current] ?? LOCALE_LABELS['pt-BR'];

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={t('language.switcher')}
        className="inline-flex items-center gap-1.5 px-2 py-1 rounded text-[12px] text-zinc-400 hover:text-zinc-100 hover:bg-white/[.04] transition-colors font-mono"
      >
        <span>{label.flag}</span>
        <span className="hidden sm:inline">{label.native}</span>
      </button>
      {open && (
        <div
          role="menu"
          aria-label={t('language.label') ?? 'Idioma'}
          className="absolute right-0 top-full mt-1 z-50 min-w-[160px] rounded-md border hairline bg-zinc-950 shadow-2xl overflow-hidden"
        >
          {LOCALES.map((loc) => {
            const isCurrent = loc === current;
            const l = LOCALE_LABELS[loc];
            return (
              <button
                key={loc}
                type="button"
                role="menuitemradio"
                aria-checked={isCurrent}
                onClick={() => void change(loc)}
                className={`w-full px-3 py-2 flex items-center gap-2 text-left text-[12.5px] transition-colors ${
                  isCurrent
                    ? 'bg-white/[.05] text-zinc-100'
                    : 'text-zinc-400 hover:bg-white/[.025] hover:text-zinc-200'
                }`}
              >
                <span>{l.flag}</span>
                <span className="flex-1">{l.native}</span>
                {isCurrent && <span className="text-emerald-300 text-[10px]">✓</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
