/**
 * SMTP — integração com mail.baby (https://www.mail.baby/apidoc.html).
 * API REST com auth via header `X-API-KEY`. Endpoint usado:
 *   POST {baseUrl}/mail/send
 *   body: { from: {email,name}, to: [{email,name}], subject, body }
 *
 * `send()` é fault-tolerant: se as credenciais não estão configuradas
 * (active=false ou apiKey vazia), vira no-op e retorna { ok: false }.
 * Logs warning mas não throw — não queremos quebrar fluxo principal
 * (alerta, reconcile) só por falha de email.
 */
import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import type { SmtpSettingsDTO } from '@repo/types';

const DEFAULT_BASE_URL = 'https://api.mailbaby.net';
const RESPONSE_TRUNCATE = 2048;

export interface SendMailInput {
  to: { email: string; name?: string };
  subject: string;
  body: string;
  /** Quando omitido, usa o from das settings. */
  from?: { email: string; name?: string };
  /**
   * Categoria livre pro EmailLog ("signup-verification", "smtp-test",
   * "alert", "trial-ending", ...). Default "generic".
   */
  kind?: string;
  /** Workspace contexto — null em testes do admin global. */
  workspaceId?: number | null;
  /** IP do request que disparou — útil pra trilha de auditoria. */
  sourceIp?: string | null;
  /**
   * UUID pré-gerado. Caller passa quando precisa renderizar o UUID no
   * footer ANTES do send (pra o user receber o mesmo id que aparece
   * no log). Quando omitido, `sendMail` gera um — útil pra envios que
   * não precisam expor o id no template.
   */
  uuid?: string;
}

export interface SendMailResult {
  ok: boolean;
  latencyMs: number;
  /** UUID do envio (mesmo gravado no EmailLog e no footer do email). */
  uuid: string;
  /** ID que o provider devolveu (mail.baby = transaction id). */
  messageId?: string | null;
  /** HTTP status do provider response, se houve. */
  providerHttpStatus?: number | null;
  error?: string;
}

export async function getSmtpSettings(): Promise<{
  provider: string;
  apiKey: string | null;
  baseUrl: string | null;
  fromEmail: string | null;
  fromName: string | null;
  active: boolean;
  updatedAt: Date | null;
  updatedBy: string | null;
}> {
  const row = await prisma.smtpSettings.findUnique({ where: { id: 1 } });
  if (!row) {
    return {
      provider: 'mailbaby',
      apiKey: null,
      baseUrl: null,
      fromEmail: null,
      fromName: null,
      active: false,
      updatedAt: null,
      updatedBy: null,
    };
  }
  return {
    provider: row.provider,
    apiKey: row.apiKey,
    baseUrl: row.baseUrl,
    fromEmail: row.fromEmail,
    fromName: row.fromName,
    active: row.active,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
  };
}

export function toSmtpSettingsDTO(
  s: Awaited<ReturnType<typeof getSmtpSettings>>,
): SmtpSettingsDTO {
  return {
    provider: s.provider as 'mailbaby',
    hasApiKey: !!s.apiKey,
    baseUrl: s.baseUrl,
    fromEmail: s.fromEmail,
    fromName: s.fromName,
    active: s.active,
    updatedAt: s.updatedAt ? s.updatedAt.toISOString() : new Date(0).toISOString(),
    updatedBy: s.updatedBy,
  };
}

export async function upsertSmtpSettings(
  patch: {
    provider?: string;
    apiKey?: string;
    baseUrl?: string;
    fromEmail?: string;
    fromName?: string;
    active?: boolean;
  },
  updatedBy: string,
): Promise<void> {
  await prisma.smtpSettings.upsert({
    where: { id: 1 },
    create: {
      id: 1,
      provider: patch.provider ?? 'mailbaby',
      apiKey: patch.apiKey ?? null,
      baseUrl: patch.baseUrl ?? null,
      fromEmail: patch.fromEmail ?? null,
      fromName: patch.fromName ?? null,
      active: patch.active ?? false,
      updatedBy,
    },
    update: {
      ...(patch.provider !== undefined ? { provider: patch.provider } : {}),
      ...(patch.apiKey !== undefined ? { apiKey: patch.apiKey } : {}),
      ...(patch.baseUrl !== undefined ? { baseUrl: patch.baseUrl } : {}),
      ...(patch.fromEmail !== undefined ? { fromEmail: patch.fromEmail } : {}),
      ...(patch.fromName !== undefined ? { fromName: patch.fromName } : {}),
      ...(patch.active !== undefined ? { active: patch.active } : {}),
      updatedBy,
    },
  });
}

/**
 * Envia 1 email via provider configurado. Hoje só mail.baby. Quando
 * desativado/sem credencial, retorna ok=false sem erro pro caller poder
 * continuar (fire-and-forget no caso de alerta, etc.).
 */
export async function sendMail(input: SendMailInput): Promise<SendMailResult> {
  const t0 = Date.now();
  const uuid = input.uuid ?? randomUUID();
  const kind = input.kind ?? 'generic';

  const persistLog = async (data: {
    ok: boolean;
    providerMessageId: string | null;
    providerHttpStatus: number | null;
    providerResponse: string | null;
    latencyMs: number;
  }) => {
    try {
      await prisma.emailLog.create({
        data: {
          uuid,
          kind,
          recipient: input.to.email,
          subject: input.subject,
          ok: data.ok,
          providerMessageId: data.providerMessageId,
          providerHttpStatus: data.providerHttpStatus,
          providerResponse: data.providerResponse?.slice(0, RESPONSE_TRUNCATE) ?? null,
          latencyMs: data.latencyMs,
          workspaceId: input.workspaceId ?? null,
          sourceIp: input.sourceIp ?? null,
        },
      });
    } catch (err) {
      // Nunca falhar um send por causa de log — apenas warn.
      // eslint-disable-next-line no-console
      console.warn('[smtp] falha ao gravar EmailLog:', err);
    }
  };

  const cfg = await getSmtpSettings();
  if (!cfg.active || !cfg.apiKey) {
    const latencyMs = Date.now() - t0;
    await persistLog({
      ok: false,
      providerMessageId: null,
      providerHttpStatus: null,
      providerResponse: 'smtp desativado ou sem apiKey',
      latencyMs,
    });
    return { ok: false, latencyMs, uuid, error: 'smtp desativado ou sem apiKey' };
  }
  const from = input.from ?? {
    email: cfg.fromEmail ?? 'noreply@scenter.cloud',
    name: cfg.fromName ?? 'sCenter',
  };
  if (!from.email) {
    const latencyMs = Date.now() - t0;
    await persistLog({
      ok: false,
      providerMessageId: null,
      providerHttpStatus: null,
      providerResponse: 'fromEmail não configurado',
      latencyMs,
    });
    return { ok: false, latencyMs, uuid, error: 'fromEmail não configurado' };
  }
  const base = (cfg.baseUrl?.replace(/\/$/, '') || DEFAULT_BASE_URL);
  try {
    // Usamos `/mail/advsend` em vez de `/mail/send` porque ele aceita
    // `from` como objeto `{email, name}` — o `/mail/send` simples exige
    // só email puro e não tem campo pra nome do remetente.
    // Doc: https://www.mail.baby/apidoc.html (schema SendMailAdv).
    // Response success: `{status:"ok", text:"<transactionId>"}`.
    const payload: Record<string, unknown> = {
      from:
        from.name && from.name.trim()
          ? { email: from.email, name: from.name.trim() }
          : from.email,
      to:
        input.to.name && input.to.name.trim()
          ? [{ email: input.to.email, name: input.to.name.trim() }]
          : input.to.email,
      subject: input.subject,
      body: input.body,
    };

    const res = await fetch(`${base}/mail/advsend`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-KEY': cfg.apiKey,
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });
    const latencyMs = Date.now() - t0;
    const rawBody = await res.text().catch(() => '');

    if (!res.ok) {
      await persistLog({
        ok: false,
        providerMessageId: null,
        providerHttpStatus: res.status,
        providerResponse: rawBody,
        latencyMs,
      });
      return {
        ok: false,
        latencyMs,
        uuid,
        providerHttpStatus: res.status,
        error: `HTTP ${res.status}: ${rawBody.slice(0, 200)}`,
      };
    }
    let messageId: string | null = null;
    try {
      const j = JSON.parse(rawBody) as { status?: string; text?: string };
      if (j.status === 'ok') messageId = j.text ?? null;
    } catch {
      // Sem body json — tudo bem.
    }
    await persistLog({
      ok: true,
      providerMessageId: messageId,
      providerHttpStatus: res.status,
      providerResponse: rawBody,
      latencyMs,
    });
    return { ok: true, latencyMs, uuid, messageId, providerHttpStatus: res.status };
  } catch (err) {
    const latencyMs = Date.now() - t0;
    const msg = err instanceof Error ? err.message : String(err);
    await persistLog({
      ok: false,
      providerMessageId: null,
      providerHttpStatus: null,
      providerResponse: `EXCEPTION: ${msg}`,
      latencyMs,
    });
    return { ok: false, latencyMs, uuid, error: msg };
  }
}
