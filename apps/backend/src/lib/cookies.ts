// cookies — helpers pra emitir e limpar os cookies de sessão (Fase B).
//
// Flags aplicadas:
//   • HttpOnly       → não acessível por JS no front (mitiga XSS)
//   • SameSite=Lax   → enviado em navegação top-level (preserva /install/<code>
//                     vindo do agent). Strict quebraria fluxo cross-tab.
//   • Secure         → só em HTTPS (auto em produção; relaxado em dev local)
//   • Path           → / pro access; /api/auth pro refresh (não vaza pra
//                     outras rotas)

import type { Response } from 'express';
import { AUTH_TTL } from '@/lib/auth';

export const COOKIE_ACCESS = 'sct_access';
export const COOKIE_REFRESH = 'sct_refresh';

const IS_PROD = process.env.NODE_ENV === 'production';
// Override pro caso de dev/staging atrás de Cloudflare Tunnel (já em HTTPS
// na borda mesmo em modo dev). Setar COOKIE_SECURE=true no .env.
const FORCE_SECURE = process.env.COOKIE_SECURE === 'true';
const SECURE = IS_PROD || FORCE_SECURE;

const COMMON_OPTS = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: SECURE,
};

const ACCESS_MAX_AGE_MS = AUTH_TTL.accessMinutes * 60 * 1000;
const REFRESH_MAX_AGE_MS = AUTH_TTL.refreshDays * 24 * 60 * 60 * 1000;

const REFRESH_PATH = '/api/auth';

export function setAccessCookie(res: Response, token: string): void {
  res.cookie(COOKIE_ACCESS, token, {
    ...COMMON_OPTS,
    path: '/',
    maxAge: ACCESS_MAX_AGE_MS,
  });
}

export function setRefreshCookie(res: Response, token: string): void {
  res.cookie(COOKIE_REFRESH, token, {
    ...COMMON_OPTS,
    path: REFRESH_PATH,
    maxAge: REFRESH_MAX_AGE_MS,
  });
}

export function clearAuthCookies(res: Response): void {
  res.clearCookie(COOKIE_ACCESS, { ...COMMON_OPTS, path: '/' });
  res.clearCookie(COOKIE_REFRESH, { ...COMMON_OPTS, path: REFRESH_PATH });
}
