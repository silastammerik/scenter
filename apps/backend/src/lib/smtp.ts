/**
 * Envio de email do sCenter. Um provider ativo por vez (tela Admin → Email):
 *
 *   • smtp     — qualquer servidor SMTP (nodemailer). Serve pra Postfix,
 *                Mailcow, Gmail/Workspace, Mailgun, Brevo, SES-SMTP, etc.
 *   • mailbaby — API REST do mail.baby (https://www.mail.baby/apidoc.html),
 *                auth via header `X-API-KEY`, endpoint POST {baseUrl}/mail/advsend.
 *   • ses      — Amazon SES pela API v2 (SendEmail), com access key + secret.
 *
 * `sendMail()` é fault-tolerant: se o envio está desativado ou faltam
 * credenciais, vira no-op e retorna { ok: false }. Loga warning mas não
 * throw — não queremos quebrar fluxo principal (alerta, reconcile) só por
 * falha de email. Toda chamada deixa uma linha no EmailLog.
 */
import { randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { prisma } from '@/lib/prisma';
import { isSelfHosted } from '@/lib/entitlements';
import type { EmailProvider, SmtpSecurity, SmtpSettingsDTO } from '@repo/types';

const DEFAULT_BASE_URL = 'https://api.mailbaby.net';
const RESPONSE_TRUNCATE = 2048;
const SMTP_CONNECT_TIMEOUT_MS = 10_000;
const SMTP_SOCKET_TIMEOUT_MS = 20_000;

const PROVIDERS: readonly EmailProvider[] = ['smtp', 'mailbaby', 'ses'];
const SMTP_SECURITIES: readonly SmtpSecurity[] = ['starttls', 'tls', 'none'];
const DEFAULT_SMTP_PORT: Record<SmtpSecurity, number> = { starttls: 587, tls: 465, none: 25 };

export interface SendMailInput {
  to: { email: string; name?: string };
  subject: string;
  /** Corpo em HTML. */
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
  /** ID que o provider devolveu (message id do SMTP/SES, transaction id do mail.baby). */
  messageId?: string | null;
  /** HTTP status do provider response, se houve (mail.baby e SES). */
  providerHttpStatus?: number | null;
  error?: string;
}

export interface MailSettings {
  provider: EmailProvider;
  apiKey: string | null;
  baseUrl: string | null;
  smtpHost: string | null;
  smtpPort: number | null;
  smtpSecurity: SmtpSecurity | null;
  smtpUser: string | null;
  smtpPass: string | null;
  sesRegion: string | null;
  sesAccessKeyId: string | null;
  sesSecretAccessKey: string | null;
  fromEmail: string | null;
  fromName: string | null;
  active: boolean;
  updatedAt: Date | null;
  updatedBy: string | null;
}

function asProvider(v: string | null | undefined): EmailProvider {
  return PROVIDERS.includes(v as EmailProvider) ? (v as EmailProvider) : 'mailbaby';
}

function asSecurity(v: string | null | undefined): SmtpSecurity | null {
  return SMTP_SECURITIES.includes(v as SmtpSecurity) ? (v as SmtpSecurity) : null;
}

export async function getSmtpSettings(): Promise<MailSettings> {
  const row = await prisma.smtpSettings.findUnique({ where: { id: 1 } });
  return {
    provider: asProvider(row?.provider),
    apiKey: row?.apiKey ?? null,
    baseUrl: row?.baseUrl ?? null,
    smtpHost: row?.smtpHost ?? null,
    smtpPort: row?.smtpPort ?? null,
    smtpSecurity: asSecurity(row?.smtpSecurity),
    smtpUser: row?.smtpUser ?? null,
    smtpPass: row?.smtpPass ?? null,
    sesRegion: row?.sesRegion ?? null,
    sesAccessKeyId: row?.sesAccessKeyId ?? null,
    sesSecretAccessKey: row?.sesSecretAccessKey ?? null,
    fromEmail: row?.fromEmail ?? null,
    fromName: row?.fromName ?? null,
    active: row?.active ?? false,
    updatedAt: row?.updatedAt ?? null,
    updatedBy: row?.updatedBy ?? null,
  };
}

/**
 * O que falta pro provider selecionado conseguir enviar. `null` = pronto.
 * A mensagem vai pro EmailLog e pro resultado do teste na tela do admin.
 */
export function missingMailConfig(s: MailSettings): string | null {
  switch (s.provider) {
    case 'smtp':
      if (!s.smtpHost) return 'SMTP: host não configurado';
      // Usuário sem senha é erro de digitação; sem usuário = relay sem auth.
      if (s.smtpUser && !s.smtpPass) return 'SMTP: senha não configurada';
      return null;
    case 'ses':
      if (!s.sesRegion) return 'Amazon SES: região não configurada';
      if (!s.sesAccessKeyId || !s.sesSecretAccessKey) return 'Amazon SES: access key/secret não configurados';
      return null;
    case 'mailbaby':
    default:
      return s.apiKey ? null : 'mail.baby: API key não configurada';
  }
}

export function toSmtpSettingsDTO(s: MailSettings): SmtpSettingsDTO {
  return {
    provider: s.provider,
    configured: missingMailConfig(s) === null,
    hasApiKey: !!s.apiKey,
    baseUrl: s.baseUrl,
    smtpHost: s.smtpHost,
    smtpPort: s.smtpPort,
    smtpSecurity: s.smtpSecurity,
    smtpUser: s.smtpUser,
    hasSmtpPass: !!s.smtpPass,
    sesRegion: s.sesRegion,
    sesAccessKeyId: s.sesAccessKeyId,
    hasSesSecret: !!s.sesSecretAccessKey,
    fromEmail: s.fromEmail,
    fromName: s.fromName,
    active: s.active,
    updatedAt: s.updatedAt ? s.updatedAt.toISOString() : new Date(0).toISOString(),
    updatedBy: s.updatedBy,
  };
}

export interface MailSettingsPatch {
  provider?: EmailProvider;
  apiKey?: string;
  baseUrl?: string;
  smtpHost?: string;
  smtpPort?: number;
  smtpSecurity?: SmtpSecurity;
  smtpUser?: string;
  smtpPass?: string;
  sesRegion?: string;
  sesAccessKeyId?: string;
  sesSecretAccessKey?: string;
  fromEmail?: string;
  fromName?: string;
  active?: boolean;
}

export async function upsertSmtpSettings(patch: MailSettingsPatch, updatedBy: string): Promise<void> {
  // Só entra no update o que veio no patch. `smtpUser: ''` limpa usuário E
  // senha (relay sem autenticação); nos demais campos string vazia é ignorada
  // pelo schema Zod da rota antes de chegar aqui.
  const data: Record<string, string | number | boolean | null> = {};
  const keys = [
    'provider', 'apiKey', 'baseUrl', 'smtpHost', 'smtpPort', 'smtpSecurity',
    'smtpPass', 'sesRegion', 'sesAccessKeyId', 'sesSecretAccessKey',
    'fromEmail', 'fromName', 'active',
  ] as const;
  for (const k of keys) {
    const v = patch[k];
    if (v !== undefined) data[k] = v;
  }
  if (patch.smtpUser !== undefined) {
    if (patch.smtpUser === '') {
      data.smtpUser = null;
      data.smtpPass = null;
    } else {
      data.smtpUser = patch.smtpUser;
    }
  }
  await prisma.smtpSettings.upsert({
    where: { id: 1 },
    create: { id: 1, provider: 'mailbaby', active: false, ...data, updatedBy },
    update: { ...data, updatedBy },
  });
}

// ── Providers ───────────────────────────────────────────────────────────

interface Party {
  email: string;
  name?: string;
}

interface ProviderResult {
  ok: boolean;
  messageId: string | null;
  httpStatus: number | null;
  /** Texto cru do provider (vai truncado pro EmailLog). */
  response: string | null;
  error?: string;
}

function cleanName(name?: string): string | undefined {
  const n = name?.replace(/[\r\n]+/g, ' ').trim();
  return n ? n : undefined;
}

/** `Nome <email>` no formato RFC 5322, com encoded-word quando o nome não é ASCII. */
function formatAddress(p: Party): string {
  const name = cleanName(p.name);
  if (!name) return p.email;
  // eslint-disable-next-line no-control-regex
  if (/^[\x20-\x7e]*$/.test(name)) {
    return `"${name.replace(/(["\\])/g, '\\$1')}" <${p.email}>`;
  }
  return `=?UTF-8?B?${Buffer.from(name, 'utf8').toString('base64')}?= <${p.email}>`;
}

async function sendViaMailbaby(cfg: MailSettings, from: Party, input: SendMailInput): Promise<ProviderResult> {
  const base = cfg.baseUrl?.replace(/\/$/, '') || DEFAULT_BASE_URL;
  // Usamos `/mail/advsend` em vez de `/mail/send` porque ele aceita
  // `from` como objeto `{email, name}` — o `/mail/send` simples exige
  // só email puro e não tem campo pra nome do remetente.
  // Doc: https://www.mail.baby/apidoc.html (schema SendMailAdv).
  // Response success: `{status:"ok", text:"<transactionId>"}`.
  const fromName = cleanName(from.name);
  const toName = cleanName(input.to.name);
  const payload: Record<string, unknown> = {
    from: fromName ? { email: from.email, name: fromName } : from.email,
    to: toName ? [{ email: input.to.email, name: toName }] : input.to.email,
    subject: input.subject,
    body: input.body,
  };
  const res = await fetch(`${base}/mail/advsend`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-KEY': cfg.apiKey ?? '',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const rawBody = await res.text().catch(() => '');
  if (!res.ok) {
    return {
      ok: false,
      messageId: null,
      httpStatus: res.status,
      response: rawBody,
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
  return { ok: true, messageId, httpStatus: res.status, response: rawBody };
}

async function sendViaSmtp(cfg: MailSettings, from: Party, input: SendMailInput): Promise<ProviderResult> {
  const security: SmtpSecurity = cfg.smtpSecurity ?? 'starttls';
  const transport = nodemailer.createTransport({
    host: cfg.smtpHost ?? undefined,
    port: cfg.smtpPort ?? DEFAULT_SMTP_PORT[security],
    // tls = TLS implícito (465); starttls = sobe pra TLS e recusa se o
    // servidor não oferecer; none = texto puro (só relay local/rede interna).
    secure: security === 'tls',
    requireTLS: security === 'starttls',
    ignoreTLS: security === 'none',
    auth: cfg.smtpUser ? { user: cfg.smtpUser, pass: cfg.smtpPass ?? '' } : undefined,
    connectionTimeout: SMTP_CONNECT_TIMEOUT_MS,
    greetingTimeout: SMTP_CONNECT_TIMEOUT_MS,
    socketTimeout: SMTP_SOCKET_TIMEOUT_MS,
  });
  try {
    const fromName = cleanName(from.name);
    const toName = cleanName(input.to.name);
    const info = await transport.sendMail({
      from: fromName ? { name: fromName, address: from.email } : from.email,
      to: toName ? { name: toName, address: input.to.email } : input.to.email,
      subject: input.subject,
      html: input.body,
    });
    const rejected = (info.rejected ?? []).map(String);
    if (rejected.length > 0) {
      return {
        ok: false,
        messageId: info.messageId ?? null,
        httpStatus: null,
        response: info.response ?? null,
        error: `destinatário recusado: ${rejected.join(', ')}`,
      };
    }
    return { ok: true, messageId: info.messageId ?? null, httpStatus: null, response: info.response ?? null };
  } finally {
    transport.close();
  }
}

async function sendViaSes(cfg: MailSettings, from: Party, input: SendMailInput): Promise<ProviderResult> {
  const client = new SESv2Client({
    region: cfg.sesRegion ?? undefined,
    credentials: {
      accessKeyId: cfg.sesAccessKeyId ?? '',
      secretAccessKey: cfg.sesSecretAccessKey ?? '',
    },
    maxAttempts: 2,
  });
  try {
    const out = await client.send(
      new SendEmailCommand({
        FromEmailAddress: formatAddress(from),
        Destination: { ToAddresses: [formatAddress(input.to)] },
        Content: {
          Simple: {
            Subject: { Data: input.subject, Charset: 'UTF-8' },
            Body: { Html: { Data: input.body, Charset: 'UTF-8' } },
          },
        },
      }),
    );
    return {
      ok: true,
      messageId: out.MessageId ?? null,
      httpStatus: out.$metadata.httpStatusCode ?? null,
      response: out.MessageId ? `MessageId: ${out.MessageId}` : null,
    };
  } catch (err) {
    // Erros do SDK trazem `name` (ex.: MessageRejected, AccessDeniedException)
    // e o status HTTP em `$metadata` — mais útil pro admin que só a mensagem.
    const e = err as { name?: string; message?: string; $metadata?: { httpStatusCode?: number } };
    const msg = `${e.name ?? 'Error'}: ${e.message ?? String(err)}`;
    return {
      ok: false,
      messageId: null,
      httpStatus: e.$metadata?.httpStatusCode ?? null,
      response: msg,
      error: msg,
    };
  } finally {
    client.destroy();
  }
}

/**
 * Envia 1 email via provider configurado (smtp, mailbaby ou ses). Quando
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
      console.warn('[mail] falha ao gravar EmailLog:', err);
    }
  };

  const skip = async (reason: string): Promise<SendMailResult> => {
    const latencyMs = Date.now() - t0;
    await persistLog({
      ok: false,
      providerMessageId: null,
      providerHttpStatus: null,
      providerResponse: reason,
      latencyMs,
    });
    return { ok: false, latencyMs, uuid, error: reason };
  };

  const cfg = await getSmtpSettings();
  if (!cfg.active) return skip('envio de email desativado');
  const missing = missingMailConfig(cfg);
  if (missing) return skip(missing);

  // Sem remetente configurado: o SaaS cai no endereço oficial; no
  // self-hosted não há default (seria enviar em nome de um domínio alheio).
  const from: Party = input.from ?? {
    email: cfg.fromEmail ?? (isSelfHosted() ? '' : 'noreply@scenter.cloud'),
    name: cfg.fromName ?? 'sCenter',
  };
  if (!from.email) return skip('fromEmail não configurado');

  let r: ProviderResult;
  try {
    if (cfg.provider === 'smtp') r = await sendViaSmtp(cfg, from, input);
    else if (cfg.provider === 'ses') r = await sendViaSes(cfg, from, input);
    else r = await sendViaMailbaby(cfg, from, input);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    r = { ok: false, messageId: null, httpStatus: null, response: `EXCEPTION: ${msg}`, error: msg };
  }

  const latencyMs = Date.now() - t0;
  await persistLog({
    ok: r.ok,
    providerMessageId: r.messageId,
    providerHttpStatus: r.httpStatus,
    providerResponse: r.response,
    latencyMs,
  });
  if (!r.ok) {
    return { ok: false, latencyMs, uuid, providerHttpStatus: r.httpStatus, error: r.error ?? 'falha no envio' };
  }
  return { ok: true, latencyMs, uuid, messageId: r.messageId, providerHttpStatus: r.httpStatus };
}
