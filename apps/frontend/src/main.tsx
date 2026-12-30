import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from '@/App';
import '@/index.css';
// i18n: init síncrono — preenche i18next.language antes do primeiro render.
// Deve vir ANTES de qualquer componente que use `useTranslation`.
import i18n from '@/i18n';
import {
  applyHreflangTags,
  applyHtmlLang,
  buildLocalePath,
  detectInitialLocale,
  localeFromPath,
} from '@/lib/locale';
import { applyTheme, applyAccent, applyDisplayFont } from '@/lib/preferences';
import { setSiteMode, type SiteMode } from '@/lib/siteMode';

// Boot SÍNCRONO do tema — antes do React montar. Sem isso o primeiro
// paint usa CSS default (sem html.dark/html.light), e componentes como
// Login que dependem de surface-1 / bg-dots pra contraste piscam light
// por ~1 frame até o useEffect de usePreferences rodar.
//
// Não-bloqueante: lê localStorage direto na chave conhecida e cai pro
// default dark se vazio/invalid. usePreferences depois confirma com
// servidor e re-aplica se necessário (mesmo tema → no-op).
if (typeof window !== 'undefined') {
  let dark = true;
  let accent = '#06b6d4'; // default = cor da marca (ciano). Era #f97316 (laranja),
  //                          o que causava flash laranja→ciano no 1º paint.
  let displayFont = 'Lilita One';
  // Brand accent cacheado (org default, escrito por App.tsx após /api/brand).
  // Aplicado SINCRONAMENTE aqui — antes era só num useEffect (depois do paint),
  // por isso piscava. Lido antes do pref do usuário pra que o pref ainda vença.
  try {
    const braw = localStorage.getItem('scenter:brand:v1');
    if (braw) {
      const b = JSON.parse(braw);
      if (typeof b?.accent === 'string') accent = b.accent;
    }
  } catch {
    // ignora
  }
  try {
    const raw = localStorage.getItem('scenter:preferences:v1');
    if (raw) {
      const p = JSON.parse(raw);
      if (typeof p?.dark === 'boolean') dark = p.dark;
      if (typeof p?.accent === 'string') accent = p.accent;
      if (typeof p?.displayFont === 'string') displayFont = p.displayFont;
    }
  } catch {
    // localStorage indisponível (private mode etc.) — usa defaults
  }
  applyTheme(dark);
  applyAccent(accent);
  applyDisplayFont(displayFont);
}

// Antes do React montar: URL é única (idioma não aparece), mas links
// legados com prefixo (`/pt-br/...`, `/en/...`, `/es/...`) continuam
// chegando — quando isso acontece, ativamos o idioma indicado pelo
// prefixo (sobrescreve detect normal) e reescrevemos a URL pra forma
// canônica via replaceState. SEO não quebra: `<link rel="canonical">`
// aponta pra URL nova.
if (typeof window !== 'undefined') {
  const { locale: urlLocale, rest } = localeFromPath(location.pathname);
  const effective = urlLocale ?? detectInitialLocale();
  applyHtmlLang(effective);
  const canonical = buildLocalePath(effective, rest) + location.search + location.hash;
  const current = location.pathname + location.search + location.hash;
  if (canonical !== current) {
    history.replaceState(null, '', canonical);
  }
  applyHreflangTags(effective, rest);
}

// SSR boot — o backend (landingSsr) injeta `window.__LANDING_BOOT__` com os
// overrides do admin pro locale renderizado. Mesclamos no i18n ANTES do 1º
// render pra que o React pinte exatamente o mesmo texto do #ssr-hero pré-pintado
// (sem flash, sem precisar do fetch que a Landing faz). A Landing ainda revalida
// via fetch depois (idempotente).
declare global {
  interface Window {
    __LANDING_BOOT__?: {
      locale: string;
      overrides: Record<string, string>;
      site?: SiteMode;
    };
  }
}
if (typeof window !== 'undefined' && window.__LANDING_BOOT__) {
  const boot = window.__LANDING_BOOT__;
  setSiteMode(boot.site);
  try {
    if (boot.overrides && Object.keys(boot.overrides).length > 0) {
      // unflatten: {"hero.subline": "x"} → {hero: {subline: "x"}}
      const nested: Record<string, unknown> = {};
      for (const [path, value] of Object.entries(boot.overrides)) {
        const parts = path.split('.');
        let cur = nested;
        for (let i = 0; i < parts.length - 1; i++) {
          const k = parts[i]!;
          if (typeof cur[k] !== 'object' || cur[k] === null) cur[k] = {};
          cur = cur[k] as Record<string, unknown>;
        }
        cur[parts[parts.length - 1]!] = value;
      }
      i18n.addResourceBundle(boot.locale, 'landing', nested, true, true);
    }
  } catch {
    // boot malformado — segue com os defaults do bundle
  }
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element not found');
}

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
