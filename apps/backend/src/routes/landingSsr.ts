// landingSsr — renderiza o HTML da landing do marketing host com o hero
// pré-pintado (SSR leve) + overrides do admin inline. Montado em GET /_render/landing;
// o nginx do frontend faz proxy do `/` do marketing host pra cá.
//
// Fluxo: busca o index.html cru do nginx (pega os asset hashes do build atual),
// resolve textos (override ?? default), renderiza, cacheia no Redis (chave inclui
// o asset hash → redeploy do front auto-invalida), serve com no-store (edição no
// admin reflete na hora; o backend fica protegido pelo cache Redis).

import { parseAcceptLanguage, SOURCE_LOCALE } from '@/lib/i18n';
import { Router, type Request, type Response } from 'express';
import { cached } from '@/lib/cache';
import {
  getLandingOverridesForLocale,
  isLandingLocale,
  type LandingLocale,
} from '@/lib/landingContent';
import { getLandingDefault } from '@/lib/landingDefaults';
import { applyPublicUrls, applySiteMode, renderLandingHtml } from '@/lib/landingHtml';
import { getSiteMode } from '@/lib/siteMode';

export const landingSsrRouter = Router();

// Origem interna do nginx do frontend (rede do compose). Sobrescrevível por env.
const FRONTEND_ORIGIN = (process.env.FRONTEND_ORIGIN ?? 'http://frontend').replace(/\/$/, '');
const TEMPLATE_TTL_SEC = 600;

/** Detecta locale: ?lang= > Accept-Language > pt-BR. */
function detectLocale(req: Request): LandingLocale {
  const q = typeof req.query.lang === 'string' ? req.query.lang : '';
  if (isLandingLocale(q)) return q;
  return parseAcceptLanguage((req.headers['accept-language'] ?? '').toString()) ?? SOURCE_LOCALE;
}

/** Extrai o hash do bundle JS principal do template (pra cache key). */
function assetHashOf(template: string): string {
  const m = /assets\/(index-[A-Za-z0-9_-]+)\.js/.exec(template);
  return m?.[1] ?? 'nohash';
}

/**
 * Origem pública da requisição (proto + host vindos do proxy). Vazio se o
 * Host não for um hostname simples: nada de refletir header arbitrário.
 */
function publicOrigin(req: Request, host: string): string {
  if (!/^[a-z0-9.-]+(?::\d{1,5})?$/i.test(host)) return '';
  const fwd = (req.headers['x-forwarded-proto'] ?? '').toString().split(',')[0]?.trim();
  const proto = fwd === 'http' || fwd === 'https' ? fwd : req.protocol;
  return `${proto}://${host.toLowerCase()}`;
}

async function fetchTemplate(): Promise<string> {
  const res = await fetch(`${FRONTEND_ORIGIN}/index.html`, {
    headers: { 'user-agent': 'scenter-ssr' },
  });
  if (!res.ok) throw new Error(`template fetch ${res.status}`);
  return res.text();
}

landingSsrRouter.get('/', async (req: Request, res: Response) => {
  const site = getSiteMode();
  let template: string;
  try {
    template = await fetchTemplate();
  } catch (err) {
    console.error('[landingSsr] template fetch falhou:', (err as Error).message);
    res.status(502).type('text/plain').send('landing temporarily unavailable');
    return;
  }

  // App host (subdomínio `app.`) → serve o SPA cru (sem hero pré-pintado).
  // Só o marketing host recebe o SSR do hero. O Host vem do nginx (proxy).
  const host = (req.headers['x-forwarded-host'] ?? req.headers.host ?? '').toString();
  const origin = publicOrigin(req, host);
  if (host.startsWith('app.')) {
    res.set('Cache-Control', 'no-store').type('text/html').send(applyPublicUrls(applySiteMode(template, site), origin));
    return;
  }

  const locale = detectLocale(req);
  const assetHash = assetHashOf(template);
  // O modo do site entra na chave: mudar o .env vale já no próximo boot.
  const mode = site.showcase ? 'showcase' : site.signupEnabled ? 'open' : 'closed';
  try {
    const html = await cached(`landing:html:${locale}:${assetHash}:${mode}`, TEMPLATE_TTL_SEC, async () => {
      const overrides = await getLandingOverridesForLocale(locale);
      const get = (key: string): string => overrides[key] ?? getLandingDefault(locale, key);
      return renderLandingHtml({ template, locale, get, overrides, site });
    });
    // no-store: edição no admin (que invalida o Redis) aparece na hora; o
    // Cloudflare/edge não segura HTML estático.
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.type('text/html').send(applyPublicUrls(html, origin));
  } catch (err) {
    console.error('[landingSsr] render falhou, servindo template cru:', (err as Error).message);
    res.set('Cache-Control', 'no-store').type('text/html').send(applyPublicUrls(applySiteMode(template, site), origin));
  }
});
