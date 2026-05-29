// landingSsr — renderiza o HTML da landing do marketing host com o hero
// pré-pintado (SSR leve) + overrides do admin inline. Montado em GET /_render/landing;
// o nginx do frontend faz proxy do `/` do marketing host pra cá.
//
// Fluxo: busca o index.html cru do nginx (pega os asset hashes do build atual),
// resolve textos (override ?? default), renderiza, cacheia no Redis (chave inclui
// o asset hash → redeploy do front auto-invalida), serve com no-store (edição no
// admin reflete na hora; o backend fica protegido pelo cache Redis).

import { Router, type Request, type Response } from 'express';
import { cached } from '@/lib/cache';
import {
  getLandingOverridesForLocale,
  isLandingLocale,
  type LandingLocale,
} from '@/lib/landingContent';
import { getLandingDefault } from '@/lib/landingDefaults';
import { renderLandingHtml } from '@/lib/landingHtml';

export const landingSsrRouter = Router();

// Origem interna do nginx do frontend (rede do compose). Sobrescrevível por env.
const FRONTEND_ORIGIN = (process.env.FRONTEND_ORIGIN ?? 'http://frontend').replace(/\/$/, '');
const TEMPLATE_TTL_SEC = 600;

/** Detecta locale: ?lang= > Accept-Language > pt-BR. */
function detectLocale(req: Request): LandingLocale {
  const q = typeof req.query.lang === 'string' ? req.query.lang : '';
  if (isLandingLocale(q)) return q;
  const al = (req.headers['accept-language'] ?? '').toString().toLowerCase();
  if (al.startsWith('en')) return 'en';
  if (al.startsWith('es')) return 'es';
  return 'pt-BR';
}

/** Extrai o hash do bundle JS principal do template (pra cache key). */
function assetHashOf(template: string): string {
  const m = /assets\/(index-[A-Za-z0-9_-]+)\.js/.exec(template);
  return m?.[1] ?? 'nohash';
}

async function fetchTemplate(): Promise<string> {
  const res = await fetch(`${FRONTEND_ORIGIN}/index.html`, {
    headers: { 'user-agent': 'scenter-ssr' },
  });
  if (!res.ok) throw new Error(`template fetch ${res.status}`);
  return res.text();
}

landingSsrRouter.get('/', async (req: Request, res: Response) => {
  let template: string;
  try {
    template = await fetchTemplate();
  } catch (err) {
    console.error('[landingSsr] template fetch falhou:', (err as Error).message);
    res.status(502).type('text/plain').send('landing temporarily unavailable');
    return;
  }

  // App host (app.scenter.cloud) → serve o SPA cru (sem hero pré-pintado).
  // Só o marketing host recebe o SSR do hero. O Host vem do nginx (proxy).
  const host = (req.headers['x-forwarded-host'] ?? req.headers.host ?? '').toString();
  if (host.startsWith('app.')) {
    res.set('Cache-Control', 'no-store').type('text/html').send(template);
    return;
  }

  const locale = detectLocale(req);
  const assetHash = assetHashOf(template);
  try {
    const html = await cached(`landing:html:${locale}:${assetHash}`, TEMPLATE_TTL_SEC, async () => {
      const overrides = await getLandingOverridesForLocale(locale);
      const get = (key: string): string => overrides[key] ?? getLandingDefault(locale, key);
      return renderLandingHtml({ template, locale, get, overrides });
    });
    // no-store: edição no admin (que invalida o Redis) aparece na hora; o
    // Cloudflare/edge não segura HTML estático.
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.type('text/html').send(html);
  } catch (err) {
    console.error('[landingSsr] render falhou, servindo template cru:', (err as Error).message);
    res.set('Cache-Control', 'no-store').type('text/html').send(template);
  }
});
