import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from '@/App';
import '@/index.css';
// i18n: init síncrono — preenche i18next.language antes do primeiro render.
// Deve vir ANTES de qualquer componente que use `useTranslation`.
import '@/i18n';
import {
  applyHreflangTags,
  applyHtmlLang,
  buildLocalePath,
  detectInitialLocale,
  localeFromPath,
} from '@/lib/locale';
import { applyTheme, applyAccent, applyDisplayFont } from '@/lib/preferences';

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
  let accent = '#f97316';
  let displayFont = 'Lilita One';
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

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element not found');
}

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
