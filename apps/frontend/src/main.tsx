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
