/**
 * secretBox — criptografia em repouso pra segredos guardados no banco
 * (ex: chaves de API de IA de cada workspace).
 *
 * - AES-256-GCM, IV aleatório de 12 bytes por registro.
 * - AAD (dado autenticado) amarra o texto cifrado ao dono: um valor copiado
 *   pra outra linha (outro workspace, outro provedor) não decifra.
 * - Formato em texto, versionado: `v1.<iv>.<tag>.<ciphertext>` (base64url).
 * - Chave mestra em `SECRETS_ENCRYPTION_KEY`: 32 bytes aleatórios, em hex
 *   (64 caracteres) ou base64. Sem ela (ou inválida) nada é salvo nem lido:
 *   NUNCA há fallback pra texto puro.
 * - Rotação: coloque a chave antiga em `SECRETS_ENCRYPTION_KEY_PREVIOUS` e a
 *   nova em `SECRETS_ENCRYPTION_KEY`. Cifra sempre com a nova; decifra com a
 *   nova e, se falhar, com a antiga (`usedPreviousKey` avisa quem chamou pra
 *   regravar com a chave nova).
 *
 * As variáveis são lidas a cada chamada (não no load do módulo) pra que a
 * falta da chave vire um erro claro na hora do uso, não um crash no boot.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const VERSION = 'v1';
const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export const SECRETS_KEY_ENV = 'SECRETS_ENCRYPTION_KEY';
export const SECRETS_PREVIOUS_KEY_ENV = 'SECRETS_ENCRYPTION_KEY_PREVIOUS';

export type SecretBoxErrorCode =
  /** `SECRETS_ENCRYPTION_KEY` não definida. */
  | 'key_missing'
  /** Chave mestra definida mas não tem 32 bytes em hex/base64. */
  | 'key_invalid'
  /** Valor guardado não está no formato esperado (ou versão desconhecida). */
  | 'bad_format'
  /** Autenticação falhou: chave mestra errada, dono errado ou dado adulterado. */
  | 'decrypt_failed';

/**
 * Erro do secretBox. A mensagem é só o código — nunca carrega o segredo, a
 * chave mestra nem o texto cifrado.
 */
export class SecretBoxError extends Error {
  constructor(public readonly code: SecretBoxErrorCode) {
    super(`secretBox: ${code}`);
    this.name = 'SecretBoxError';
  }
}

/** Decodifica a chave mestra (hex de 64 chars ou base64/base64url de 32 bytes). */
export function parseMasterKey(raw: string | undefined | null): Buffer {
  const value = (raw ?? '').trim();
  if (!value) throw new SecretBoxError('key_missing');
  if (/^[0-9a-fA-F]{64}$/.test(value)) return Buffer.from(value, 'hex');
  if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(value)) {
    const buf = Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    if (buf.length === KEY_BYTES) return buf;
  }
  throw new SecretBoxError('key_invalid');
}

function currentKey(): Buffer {
  return parseMasterKey(process.env[SECRETS_KEY_ENV]);
}

/** Chave anterior (rotação). Ausente ou inválida = sem chave anterior. */
function previousKey(): Buffer | null {
  const raw = process.env[SECRETS_PREVIOUS_KEY_ENV];
  if (!raw || !raw.trim()) return null;
  try {
    return parseMasterKey(raw);
  } catch {
    return null;
  }
}

/** `null` quando a chave mestra está ok; senão o motivo. */
export function secretBoxStatus(): 'key_missing' | 'key_invalid' | null {
  try {
    currentKey();
    return null;
  } catch (err) {
    return err instanceof SecretBoxError && err.code === 'key_missing' ? 'key_missing' : 'key_invalid';
  }
}

const b64u = (buf: Buffer): string => buf.toString('base64url');

/**
 * Cifra `plaintext` amarrado ao `aad` (identidade do dono, ex:
 * `ws:12:ai:openai`). Lança `SecretBoxError` se a chave mestra faltar.
 */
export function encryptSecret(plaintext: string, aad: string): string {
  const key = currentKey();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [VERSION, b64u(iv), b64u(cipher.getAuthTag()), b64u(ciphertext)].join('.');
}

function tryDecrypt(key: Buffer, iv: Buffer, tag: Buffer, ciphertext: Buffer, aad: string): string | null {
  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export interface DecryptedSecret {
  plaintext: string;
  /** true = só decifrou com `SECRETS_ENCRYPTION_KEY_PREVIOUS`; regrave. */
  usedPreviousKey: boolean;
}

/** Decifra e informa qual chave mestra funcionou. Ver `decryptSecret`. */
export function openSecret(token: string, aad: string): DecryptedSecret {
  const key = currentKey();
  const parts = typeof token === 'string' ? token.split('.') : [];
  if (parts.length !== 4 || parts[0] !== VERSION) throw new SecretBoxError('bad_format');
  if (!parts.slice(1).every((p) => /^[A-Za-z0-9_-]*$/.test(p))) throw new SecretBoxError('bad_format');
  const iv = Buffer.from(parts[1]!, 'base64url');
  const tag = Buffer.from(parts[2]!, 'base64url');
  const ciphertext = Buffer.from(parts[3]!, 'base64url');
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new SecretBoxError('bad_format');

  const withCurrent = tryDecrypt(key, iv, tag, ciphertext, aad);
  if (withCurrent !== null) return { plaintext: withCurrent, usedPreviousKey: false };

  const previous = previousKey();
  if (previous) {
    const withPrevious = tryDecrypt(previous, iv, tag, ciphertext, aad);
    if (withPrevious !== null) return { plaintext: withPrevious, usedPreviousKey: true };
  }
  throw new SecretBoxError('decrypt_failed');
}

/**
 * Decifra um valor produzido por `encryptSecret` com o MESMO `aad`. Lança
 * `SecretBoxError` se a chave mestra faltar, o formato for desconhecido, o
 * dado tiver sido adulterado ou o `aad` (dono) não bater.
 */
export function decryptSecret(token: string, aad: string): string {
  return openSecret(token, aad).plaintext;
}
