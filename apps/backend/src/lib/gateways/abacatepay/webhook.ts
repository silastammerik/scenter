/**
 * Helpers de verificação + parsing de webhooks do AbacatePay.
 *
 * A orquestração (verificar → registrar → aplicar efeitos) vive no
 * `adapter.ts`; aqui ficam só as funções puras de cripto e extração de
 * campos do payload v2.
 *
 * Verificação em 2 camadas (modelo oficial AbacatePay v2):
 *   1. Query secret (`?webhookSecret=`) — autenticador real, privado por
 *      webhook. Prova que veio do AbacatePay.
 *   2. HMAC `X-Webhook-Signature` (base64, chave pública global) —
 *      garante integridade do corpo. Como a chave é pública, sozinha não
 *      autentica; é complementar.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Chave PÚBLICA global do AbacatePay usada como segredo do HMAC de
 * integridade. NÃO é o `webhookSecret` por-webhook — é uma constante
 * publicada na doc oficial, igual pra todos os integradores.
 *
 * Fonte: https://docs.abacatepay.com/pages/webhooks (exemplo Node.js).
 */
export const ABACATEPAY_PUBLIC_KEY =
  't9dXRhHHo3yDEj5pVDYz0frf7q6bMKyMRmxxCPIPp3RCplBfXRxqlC6ZpiWmOqj4L63qEaeUOtrCI8P0VMUgo6iIga2ri9ogaHFs0WIIywSMg0q7RmBfybe1E5XJcfC4IW3alNqym0tXoAKkzvfEjZxV6bE0oG2zJrNNYmUCKZyV0KZ3JS8Votf9EAWWYdiDkMkpbMdPggfh1EqHlVkMiTady6jOR3hyzGEHrIz2Ret0xHKMbiqkr9HS1JhNHDX9';

/** Comparação timing-safe de duas strings (camada 1 — query secret). */
export function safeStrEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  try {
    return timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

/**
 * Camada 2 — integridade do corpo. Recalcula
 * `base64(HMAC-SHA256(rawBody, ABACATEPAY_PUBLIC_KEY))` e compara
 * (timing-safe) com o header `X-Webhook-Signature`. O header pode vir
 * com prefixo "sha256=" em alguns ambientes — normaliza.
 */
export function verifyHmac(rawBody: string, signatureHeader: string): boolean {
  if (!signatureHeader) return false;
  const received = signatureHeader.startsWith('sha256=')
    ? signatureHeader.slice(7)
    : signatureHeader;
  const computed = createHmac('sha256', ABACATEPAY_PUBLIC_KEY)
    .update(Buffer.from(rawBody, 'utf8'))
    .digest('base64');
  return safeStrEqual(computed, received);
}

/**
 * Desaninha `data[key]` quando o payload v2 encapsula o recurso (ex.:
 * `data.checkout`, `data.subscription`). Retorna o próprio `data` quando
 * não há aninhamento (compat com formato flat de testes/legado).
 */
export function unwrap(data: unknown, key: string): Record<string, unknown> {
  if (data && typeof data === 'object') {
    const inner = (data as Record<string, unknown>)[key];
    if (inner && typeof inner === 'object') return inner as Record<string, unknown>;
    return data as Record<string, unknown>;
  }
  return {};
}

export function extractDateField(data: unknown, key: string): Date | null {
  if (!data || typeof data !== 'object') return null;
  const v = (data as Record<string, unknown>)[key];
  if (typeof v !== 'string') return null;
  const d = new Date(v);
  return Number.isFinite(d.getTime()) ? d : null;
}

export function extractStr(data: unknown, key: string): string | null {
  if (!data || typeof data !== 'object') return null;
  const v = (data as Record<string, unknown>)[key];
  return typeof v === 'string' ? v : null;
}
