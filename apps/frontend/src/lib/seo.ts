/**
 * Gerenciamento de meta tags por rota/idioma — sem dependência externa
 * (react-helmet é pesado pra o que precisamos). Atualiza `document.title`,
 * meta description, OG/Twitter tags e canonical em runtime.
 *
 * Quando `jsonLd` é fornecido, injeta um `<script type="application/ld+json">`
 * identificável por `data-seo-jsonld` — o efeito remove o script anterior
 * antes de injetar o novo (evita duplicação em hot reload).
 *
 * Convenção: o título recebido **não** inclui o sufixo "· sCenter" —
 * o hook adiciona. Pra páginas onde o título já é a marca (home/landing),
 * passe `titleAsIs: true`.
 */

import { useEffect } from 'react';

interface SeoOptions {
  title: string;
  description: string;
  /** Quando true, não adiciona o sufixo "· sCenter" ao título. */
  titleAsIs?: boolean;
  /** URL canônica absoluta. Default: window.location.origin + pathname. */
  canonicalUrl?: string;
  /** Imagem 1200×630 absoluta pra OG/Twitter. */
  imageUrl?: string;
  /** Locale BCP-47 — atualiza `<html lang>` e `og:locale`. */
  locale?: 'pt-BR' | 'en' | 'es';
  /** JSON-LD a injetar (objeto JS — serializado pelo hook). */
  jsonLd?: object | object[];
}

const BRAND_SUFFIX = ' · sCenter';
const SCRIPT_ATTR = 'data-seo-jsonld';

function setMeta(selector: string, attr: string, value: string) {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector(selector);
  if (!el) {
    el = document.createElement('meta');
    // Detecta se é name= ou property= baseado no seletor.
    const m = /^meta\[(name|property)="([^"]+)"\]$/.exec(selector);
    if (m) {
      el.setAttribute(m[1]!, m[2]!);
      document.head.appendChild(el);
    } else {
      return;
    }
  }
  el.setAttribute(attr, value);
}

function setLink(rel: string, href: string) {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector(`link[rel="${rel}"]`);
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', rel);
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

function setJsonLd(payload: object | object[]) {
  if (typeof document === 'undefined') return;
  // Remove o anterior pra evitar duplicação no HMR.
  document.head.querySelectorAll(`script[${SCRIPT_ATTR}]`).forEach((n) => n.remove());
  const arr = Array.isArray(payload) ? payload : [payload];
  for (const obj of arr) {
    const s = document.createElement('script');
    s.setAttribute('type', 'application/ld+json');
    s.setAttribute(SCRIPT_ATTR, 'true');
    s.textContent = JSON.stringify(obj);
    document.head.appendChild(s);
  }
}

function localeToOg(locale: SeoOptions['locale']): string {
  switch (locale) {
    case 'en':
      return 'en_US';
    case 'es':
      return 'es_419';
    default:
      return 'pt_BR';
  }
}

export function useSeoHead(opts: SeoOptions): void {
  const {
    title,
    description,
    titleAsIs = false,
    canonicalUrl,
    imageUrl,
    locale,
    jsonLd,
  } = opts;

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const finalTitle = titleAsIs ? title : `${title}${BRAND_SUFFIX}`;
    document.title = finalTitle;

    if (locale) {
      document.documentElement.setAttribute('lang', locale);
    }

    setMeta('meta[name="description"]', 'content', description);

    // Open Graph
    setMeta('meta[property="og:title"]', 'content', finalTitle);
    setMeta('meta[property="og:description"]', 'content', description);
    if (locale) setMeta('meta[property="og:locale"]', 'content', localeToOg(locale));

    // Twitter
    setMeta('meta[name="twitter:title"]', 'content', finalTitle);
    setMeta('meta[name="twitter:description"]', 'content', description);

    if (canonicalUrl) {
      setLink('canonical', canonicalUrl);
      setMeta('meta[property="og:url"]', 'content', canonicalUrl);
    }

    if (imageUrl) {
      setMeta('meta[property="og:image"]', 'content', imageUrl);
      setMeta('meta[name="twitter:image"]', 'content', imageUrl);
    }

    if (jsonLd) setJsonLd(jsonLd);
  }, [title, description, titleAsIs, canonicalUrl, imageUrl, locale, jsonLd]);
}

/**
 * Helpers pra montar payloads JSON-LD comuns. Útil pra landing — não
 * precisa duplicar boilerplate de "@context" em cada chamada.
 */
export const jsonLd = {
  organization(opts: { url: string; logoUrl?: string; sameAs?: string[] }) {
    return {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: 'sCenter',
      legalName: 'sCenter Tecnologia LTDA',
      url: opts.url,
      ...(opts.logoUrl ? { logo: opts.logoUrl } : {}),
      ...(opts.sameAs?.length ? { sameAs: opts.sameAs } : {}),
    };
  },
  website(opts: { url: string; name?: string; inLanguage?: string }) {
    return {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: opts.name ?? 'sCenter',
      url: opts.url,
      ...(opts.inLanguage ? { inLanguage: opts.inLanguage } : {}),
    };
  },
  softwareApplication(opts: {
    name: string;
    description: string;
    url: string;
    priceCurrency?: string;
    price?: string;
    operatingSystem?: string;
    applicationCategory?: string;
  }) {
    return {
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: opts.name,
      description: opts.description,
      url: opts.url,
      operatingSystem: opts.operatingSystem ?? 'Linux',
      applicationCategory: opts.applicationCategory ?? 'DeveloperApplication',
      ...(opts.price != null
        ? {
            offers: {
              '@type': 'Offer',
              price: opts.price,
              priceCurrency: opts.priceCurrency ?? 'BRL',
            },
          }
        : {}),
    };
  },
};
