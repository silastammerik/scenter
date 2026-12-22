/**
 * Implementações dos 5 tipos de probe agendado:
 *
 *   1. `icmp`       — ping ICMP (delegado pro lib/icmpPing antigo)
 *   2. `http`       — GET na URL, valida status code esperado + opcional content match
 *   3. `tcp`        — abre socket em host:port
 *   4. `dns`        — resolve hostname pelo recordType, opcional check de valor esperado
 *   5. `ssl_expiry` — TLS handshake + lê cert, devolve daysToExpiry
 *
 * Todos retornam o mesmo formato `ProbeResult` pra que o worker grave
 * uniformemente no `ProxyProbeResult` (e renderize uniforme na UI).
 *
 * `status` é semanticamente reaproveitado por tipo:
 *   - icmp:       loss% × 100 (legacy compat com icmpPing.ts)
 *   - http:       HTTP status code
 *   - tcp/dns:    0 quando OK, null quando erro
 *   - ssl_expiry: dias até expirar (positivo OK, negativo já expirou)
 */
import net from 'node:net';
import dns from 'node:dns/promises';
import tls from 'node:tls';
import { pingHost } from '@/lib/icmpPing';

export type ProbeKind = 'icmp' | 'http' | 'tcp' | 'dns' | 'ssl_expiry';

export interface ProbeResult {
  ok: boolean;
  /** Tempo total da operação em ms. Pra `dns`/`ssl_expiry` é o tempo
   *  do handshake — útil pra detectar lentidão. */
  latencyMs: number | null;
  /** Semântica varia por tipo (ver doc no topo). */
  status: number | null;
  error: string | null;
  /** IP observado (quando aplicável — DNS lookup, TLS peer). Pra debug
   *  ("resolveu pra qual IP afinal?"). */
  observedRemoteIp?: string | null;
}

export interface HttpProbeParams {
  /** Status codes aceitos como OK. Default: [200..299]. */
  expectedStatuses?: number[];
  /** Substring que DEVE aparecer no body (case-sensitive). Quando ausente,
   *  só valida status. */
  expectStringMatch?: string;
  /** Default `GET`. `HEAD` quando não precisa do body. */
  method?: 'GET' | 'HEAD';
  /** Default `true`. */
  followRedirects?: boolean;
  /** User-Agent customizado. Default identifica sCenter pra distinguir
   *  no log do servidor monitorado. */
  userAgent?: string;
}

export interface TcpProbeParams {
  port: number;
}

export interface DnsProbeParams {
  recordType: 'A' | 'AAAA' | 'CNAME' | 'MX' | 'TXT' | 'NS';
  /** Substring que DEVE aparecer em pelo menos um registro retornado.
   *  Quando omitido, só valida que retornou >= 1 registro. */
  expectedValue?: string;
  /** IP do resolver custom (ex.: `8.8.8.8`). Default = resolver do sistema. */
  resolver?: string;
}

export interface SslExpiryProbeParams {
  /** Porta TLS. Default: 443. */
  port?: number;
  /** Quantos dias antes de expirar viramos `ok=false`. Default: 14. */
  warnDaysBeforeExpiry?: number;
  /** SNI hostname — quando o cert é diferente do hostname do target. */
  serverName?: string;
}

const HTTP_DEFAULT_USER_AGENT = 'sCenter-Monitor/1.0 (+https://github.com/silastammerik/scenter)';

// ─── HTTP ─────────────────────────────────────────────────────────────

export async function probeHttp(
  target: string,
  paramsRaw: HttpProbeParams,
  timeoutSec: number,
): Promise<ProbeResult> {
  const params = paramsRaw ?? {};
  const expected = Array.isArray(params.expectedStatuses) && params.expectedStatuses.length > 0
    ? params.expectedStatuses
    : null; // null = [200..299]
  const method = params.method ?? 'GET';
  const follow = params.followRedirects !== false;
  const start = Date.now();
  const controller = new AbortController();
  const killTimer = setTimeout(() => controller.abort(), timeoutSec * 1000);
  try {
    const res = await fetch(target, {
      method,
      redirect: follow ? 'follow' : 'manual',
      signal: controller.signal,
      headers: { 'User-Agent': params.userAgent ?? HTTP_DEFAULT_USER_AGENT },
    });
    const latencyMs = Date.now() - start;
    const status = res.status;
    const statusOk = expected
      ? expected.includes(status)
      : status >= 200 && status < 300;
    if (!statusOk) {
      return {
        ok: false,
        latencyMs,
        status,
        error: `HTTP ${status} (esperado: ${expected ? expected.join('/') : '2xx'})`,
      };
    }
    if (params.expectStringMatch) {
      const text = await res.text();
      if (!text.includes(params.expectStringMatch)) {
        return {
          ok: false,
          latencyMs,
          status,
          error: `content match falhou — string "${params.expectStringMatch}" não encontrada`,
        };
      }
    }
    return { ok: true, latencyMs, status, error: null };
  } catch (err) {
    const latencyMs = Date.now() - start;
    const msg = err instanceof Error ? err.message : String(err);
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      latencyMs,
      status: null,
      error: isAbort ? `timeout (${timeoutSec}s)` : msg,
    };
  } finally {
    clearTimeout(killTimer);
  }
}

// ─── TCP ──────────────────────────────────────────────────────────────

export async function probeTcp(
  host: string,
  port: number,
  timeoutSec: number,
): Promise<ProbeResult> {
  return new Promise((resolve) => {
    const start = Date.now();
    const sock = new net.Socket();
    let done = false;
    const finish = (r: ProbeResult) => {
      if (done) return;
      done = true;
      sock.destroy();
      resolve(r);
    };
    const killTimer = setTimeout(() => {
      finish({
        ok: false,
        latencyMs: Date.now() - start,
        status: null,
        error: `timeout (${timeoutSec}s)`,
      });
    }, timeoutSec * 1000);
    sock.setTimeout(timeoutSec * 1000);
    sock.once('connect', () => {
      clearTimeout(killTimer);
      finish({
        ok: true,
        latencyMs: Date.now() - start,
        status: 0,
        error: null,
        observedRemoteIp: sock.remoteAddress ?? null,
      });
    });
    sock.once('timeout', () => {
      clearTimeout(killTimer);
      finish({
        ok: false,
        latencyMs: Date.now() - start,
        status: null,
        error: `timeout (${timeoutSec}s)`,
      });
    });
    sock.once('error', (err) => {
      clearTimeout(killTimer);
      finish({
        ok: false,
        latencyMs: Date.now() - start,
        status: null,
        error: err.message,
      });
    });
    sock.connect(port, host);
  });
}

// ─── DNS ──────────────────────────────────────────────────────────────

export async function probeDns(
  host: string,
  params: DnsProbeParams,
  timeoutSec: number,
): Promise<ProbeResult> {
  const start = Date.now();
  try {
    const resolver = params.resolver
      ? (() => {
          const r = new dns.Resolver();
          r.setServers([params.resolver!]);
          return r;
        })()
      : dns;
    const recordType = params.recordType ?? 'A';
    const timer = new Promise<never>((_, rej) =>
      setTimeout(() => rej(new Error(`timeout (${timeoutSec}s)`)), timeoutSec * 1000),
    );
    let records: string[] = [];
    let firstIp: string | null = null;
    switch (recordType) {
      case 'A': {
        const r = await Promise.race([resolver.resolve4(host), timer]);
        records = r;
        firstIp = r[0] ?? null;
        break;
      }
      case 'AAAA': {
        const r = await Promise.race([resolver.resolve6(host), timer]);
        records = r;
        firstIp = r[0] ?? null;
        break;
      }
      case 'CNAME': {
        const r = await Promise.race([resolver.resolveCname(host), timer]);
        records = r;
        break;
      }
      case 'MX': {
        const r = await Promise.race([resolver.resolveMx(host), timer]);
        records = r.map((mx) => `${mx.priority} ${mx.exchange}`);
        break;
      }
      case 'TXT': {
        const r = await Promise.race([resolver.resolveTxt(host), timer]);
        records = r.map((arr) => arr.join(''));
        break;
      }
      case 'NS': {
        const r = await Promise.race([resolver.resolveNs(host), timer]);
        records = r;
        break;
      }
    }
    const latencyMs = Date.now() - start;
    if (records.length === 0) {
      return { ok: false, latencyMs, status: null, error: `nenhum registro ${recordType}` };
    }
    if (params.expectedValue) {
      const match = records.some((r) => r.includes(params.expectedValue!));
      if (!match) {
        return {
          ok: false,
          latencyMs,
          status: null,
          error: `valor esperado "${params.expectedValue}" não está em ${recordType} (recebido: ${records.join(', ').slice(0, 200)})`,
        };
      }
    }
    return { ok: true, latencyMs, status: 0, error: null, observedRemoteIp: firstIp };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      status: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// ─── SSL expiry ───────────────────────────────────────────────────────

export async function probeSslExpiry(
  host: string,
  params: SslExpiryProbeParams,
  timeoutSec: number,
): Promise<ProbeResult> {
  const port = params.port ?? 443;
  const warnDays = params.warnDaysBeforeExpiry ?? 14;
  const serverName = params.serverName ?? host;
  return new Promise((resolve) => {
    const start = Date.now();
    let done = false;
    const finish = (r: ProbeResult) => {
      if (done) return;
      done = true;
      try { sock?.destroy(); } catch { /* ignore */ }
      resolve(r);
    };
    const killTimer = setTimeout(() => {
      finish({
        ok: false,
        latencyMs: Date.now() - start,
        status: null,
        error: `timeout (${timeoutSec}s)`,
      });
    }, timeoutSec * 1000);
    let sock: tls.TLSSocket | null = null;
    try {
      sock = tls.connect(
        {
          host,
          port,
          servername: serverName,
          // Aceitar self-signed pra ainda conseguir checar expiry — é uma
          // informação útil mesmo quando a CA não é trusted (cPanel default).
          rejectUnauthorized: false,
          timeout: timeoutSec * 1000,
        },
        () => {
          clearTimeout(killTimer);
          const cert = sock!.getPeerCertificate();
          if (!cert || !cert.valid_to) {
            finish({
              ok: false,
              latencyMs: Date.now() - start,
              status: null,
              error: 'cert sem campo valid_to',
            });
            return;
          }
          const expiryMs = Date.parse(cert.valid_to);
          const daysToExpiry = Math.floor((expiryMs - Date.now()) / (24 * 60 * 60_000));
          const ok = daysToExpiry > warnDays;
          finish({
            ok,
            latencyMs: Date.now() - start,
            status: daysToExpiry,
            error: ok
              ? null
              : daysToExpiry < 0
                ? `cert expirou há ${Math.abs(daysToExpiry)} dias`
                : `cert expira em ${daysToExpiry} dias (limite: ${warnDays})`,
            observedRemoteIp: sock!.remoteAddress ?? null,
          });
        },
      );
      sock.once('error', (err) => {
        clearTimeout(killTimer);
        finish({
          ok: false,
          latencyMs: Date.now() - start,
          status: null,
          error: err.message,
        });
      });
      sock.once('timeout', () => {
        clearTimeout(killTimer);
        finish({
          ok: false,
          latencyMs: Date.now() - start,
          status: null,
          error: `timeout (${timeoutSec}s)`,
        });
      });
    } catch (err) {
      clearTimeout(killTimer);
      finish({
        ok: false,
        latencyMs: Date.now() - start,
        status: null,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}

// ─── Dispatcher ───────────────────────────────────────────────────────

export interface DispatchInput {
  kind: ProbeKind;
  target: string;
  timeoutSec: number;
  /** Parâmetros type-specific, parseados de paramsJson. */
  params: unknown;
}

/**
 * Roteia pro implementador correto. Erros de parsing/validação caem
 * em `ok=false` com mensagem clara — worker NUNCA throwa, sempre
 * grava um result.
 */
export async function dispatchProbe(input: DispatchInput): Promise<ProbeResult> {
  switch (input.kind) {
    case 'icmp': {
      // Legacy: target pode vir como URL antiga ("https://host"); extrai hostname.
      const host = parseHostFromTarget(input.target);
      const r = await pingHost(host, { timeoutSec: input.timeoutSec });
      // Mantém semântica antiga: `status` = loss% × 100.
      return {
        ok: r.ok,
        latencyMs: r.latencyMs,
        status: Math.round(r.lossPct * 100),
        error: r.error,
      };
    }
    case 'http':
      return probeHttp(input.target, (input.params as HttpProbeParams) ?? {}, input.timeoutSec);
    case 'tcp': {
      const p = input.params as TcpProbeParams | null;
      if (!p || typeof p.port !== 'number') {
        return { ok: false, latencyMs: null, status: null, error: 'tcp: falta param port' };
      }
      const host = parseHostFromTarget(input.target);
      return probeTcp(host, p.port, input.timeoutSec);
    }
    case 'dns': {
      const p = input.params as DnsProbeParams | null;
      if (!p || typeof p.recordType !== 'string') {
        return { ok: false, latencyMs: null, status: null, error: 'dns: falta param recordType' };
      }
      return probeDns(input.target, p, input.timeoutSec);
    }
    case 'ssl_expiry': {
      const p = (input.params as SslExpiryProbeParams) ?? {};
      const host = parseHostFromTarget(input.target);
      return probeSslExpiry(host, p, input.timeoutSec);
    }
    default:
      return {
        ok: false,
        latencyMs: null,
        status: null,
        error: `kind desconhecido: ${input.kind}`,
      };
  }
}

/** Aceita IP/hostname/URL e devolve só o hostname. */
function parseHostFromTarget(t: string): string {
  const s = (t ?? '').trim();
  if (/^https?:\/\//i.test(s)) {
    try {
      return new URL(s).hostname;
    } catch {
      return s;
    }
  }
  return s.split(':')[0] ?? s;
}
