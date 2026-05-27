/**
 * Helpers do device-code flow (sem-token install do agent).
 *
 * Code format: 8 chars sem ambíguos (sem 0/O/1/I/l), agrupado 4-4
 * pra facilitar digitação manual ("K3R7-M9XQ"). Charset de 32 chars
 * dá 32^8 ≈ 1.1 trilhão de combinações — colisões irrelevantes com
 * TTL de 10min.
 *
 * TTL: 10 min. Limpeza periódica via job (purge) ou lazy (verificar
 * expiresAt na rota de polling).
 */
import { randomBytes } from 'node:crypto';

/** Charset sem ambíguos. 32 chars. */
const CHARSET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export const DEVICE_CODE_TTL_MS = 10 * 60_000; // 10 min

/** Gera um code novo no formato `XXXX-XXXX`. Não verifica colisão — o
 *  unique constraint no banco trata; caller pode tentar de novo. */
export function generateDeviceCode(): string {
  const bytes = randomBytes(8);
  let s = '';
  for (let i = 0; i < 8; i++) {
    s += CHARSET[bytes[i]! % CHARSET.length];
  }
  return `${s.slice(0, 4)}-${s.slice(4, 8)}`;
}

/** Valida formato XXXX-XXXX (chars do CHARSET). Defensivo contra path
 *  injection no GET de polling — só aceita o que geramos. */
export function isValidDeviceCode(s: string): boolean {
  return /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(s) && !/[0OI1l]/.test(s);
}
