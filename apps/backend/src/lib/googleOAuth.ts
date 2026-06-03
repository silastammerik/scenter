import { OAuth2Client } from 'google-auth-library';
import { prisma } from '@/lib/prisma';

export interface GoogleOAuthSettings {
  clientId: string | null;
  active: boolean;
  updatedAt: Date | null;
  updatedBy: string | null;
}

export interface GoogleProfile {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string;
  picture: string | null;
}

// Cache simples em memória — evita query a cada login. TTL curto pra
// mudanças no admin se propagarem rápido (sem precisar reiniciar processo).
const CACHE_TTL_MS = 30_000;
let cache: { value: GoogleOAuthSettings; expiresAt: number } | null = null;

export function invalidateGoogleSettingsCache(): void {
  cache = null;
}

async function loadFromDb(): Promise<GoogleOAuthSettings> {
  const row = await prisma.googleOAuthSettings.findUnique({ where: { id: 1 } });
  if (!row) {
    // Inicializa o singleton na primeira leitura.
    const created = await prisma.googleOAuthSettings.create({
      data: { id: 1, active: false },
    });
    return {
      clientId: created.clientId,
      active: created.active,
      updatedAt: created.updatedAt,
      updatedBy: created.updatedBy,
    };
  }
  return {
    clientId: row.clientId,
    active: row.active,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
  };
}

export async function getGoogleSettings(): Promise<GoogleOAuthSettings> {
  const now = Date.now();
  if (cache && cache.expiresAt > now) return cache.value;
  const value = await loadFromDb();
  cache = { value, expiresAt: now + CACHE_TTL_MS };
  return value;
}

/** Atualiza settings no banco. `clientId` undefined = mantém; null/'' = limpa. */
export async function upsertGoogleSettings(
  patch: { clientId?: string | null; active?: boolean },
  updatedBy: string | null,
): Promise<GoogleOAuthSettings> {
  // Garante row id=1.
  await loadFromDb();

  const data: Record<string, unknown> = { updatedBy };
  if (patch.clientId !== undefined) {
    const trimmed = (patch.clientId ?? '').trim();
    data.clientId = trimmed.length > 0 ? trimmed : null;
  }
  if (patch.active !== undefined) data.active = patch.active;

  const row = await prisma.googleOAuthSettings.update({ where: { id: 1 }, data });
  invalidateGoogleSettingsCache();
  return {
    clientId: row.clientId,
    active: row.active,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
  };
}

/** True quando o login Google está pronto pra uso (active + clientId). */
export async function isGoogleEnabled(): Promise<boolean> {
  const s = await getGoogleSettings();
  return s.active && !!s.clientId;
}

/**
 * Verifica um ID token (JWT) emitido pelo Google Identity Services no
 * front. Confere assinatura, `aud` (precisa ser nosso clientId),
 * `iss` (accounts.google.com) e expiração.
 */
export async function verifyGoogleIdToken(idToken: string): Promise<GoogleProfile> {
  const settings = await getGoogleSettings();
  if (!settings.active || !settings.clientId) {
    throw new Error('login Google desativado');
  }

  const client = new OAuth2Client(settings.clientId);
  const ticket = await client.verifyIdToken({
    idToken,
    audience: settings.clientId,
  });
  const payload = ticket.getPayload();
  if (!payload) throw new Error('payload do token Google ausente');
  if (!payload.sub || !payload.email) throw new Error('token Google sem sub/email');

  return {
    sub: payload.sub,
    email: payload.email.toLowerCase(),
    emailVerified: payload.email_verified === true,
    name: (payload.name ?? payload.email.split('@')[0] ?? 'Usuário').trim(),
    picture: payload.picture ?? null,
  };
}
