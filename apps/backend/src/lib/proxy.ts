/**
 * Proxy outbound — usado pra probes externos (ping HTTP via webshare.io
 * ou similar) e qualquer fetch que queira sair "de fora".
 *
 * Suporta HTTP e SOCKS5. Singleton-per-process: a configuração é lida
 * 1x do banco, cacheada em memória por 30s e renovada on-demand. Quando
 * `active=false` ou faltam credenciais, `getProxyAgent()` retorna null
 * e o caller faz fetch direto (comportamento explícito, sem fallback
 * silencioso pra evitar surpresa).
 */
import https from 'https';
import http from 'http';
import { URL } from 'url';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';
import type { Agent } from 'http';
import { prisma } from '@/lib/prisma';
import type { ProxySettingsDTO, ProxyProtocol, ProxyTestResult } from '@repo/types';

const CACHE_TTL_MS = 30_000;

interface CachedProxy {
  at: number;
  agent: Agent | null;
  url: string | null;
  config: ProxySettingsDTO | null;
}

let cache: CachedProxy = { at: 0, agent: null, url: null, config: null };

function buildProxyUrl(opts: {
  protocol: ProxyProtocol;
  host: string;
  port: number;
  username: string | null;
  password: string | null;
}): string {
  const scheme = opts.protocol === 'socks5' ? 'socks5' : 'http';
  const auth =
    opts.username || opts.password
      ? `${encodeURIComponent(opts.username ?? '')}:${encodeURIComponent(opts.password ?? '')}@`
      : '';
  return `${scheme}://${auth}${opts.host}:${opts.port}`;
}

function buildAgent(url: string, protocol: ProxyProtocol): Agent {
  if (protocol === 'socks5') {
    return new SocksProxyAgent(url);
  }
  return new HttpsProxyAgent(url);
}

async function loadFresh(): Promise<CachedProxy> {
  const row = await prisma.proxySettings.findUnique({ where: { id: 1 } });
  if (!row || !row.active || !row.host || !row.port) {
    return { at: Date.now(), agent: null, url: null, config: null };
  }
  const protocol = (row.protocol === 'socks5' ? 'socks5' : 'http') as ProxyProtocol;
  const url = buildProxyUrl({
    protocol,
    host: row.host,
    port: row.port,
    username: row.username,
    password: row.password,
  });
  const agent = buildAgent(url, protocol);
  const config: ProxySettingsDTO = {
    protocol,
    host: row.host,
    port: row.port,
    username: row.username,
    hasPassword: !!row.password,
    active: row.active,
    provider: row.provider,
    updatedAt: row.updatedAt.toISOString(),
  };
  return { at: Date.now(), agent, url, config };
}

/**
 * Retorna o agent pronto pra usar com `node-fetch`-like (`fetch({ agent })`)
 * ou com `https.request({ agent })`. Null quando proxy desligado.
 */
export async function getProxyAgent(): Promise<Agent | null> {
  if (Date.now() - cache.at > CACHE_TTL_MS) {
    cache = await loadFresh();
  }
  return cache.agent;
}

/** Força refresh da cache — chamar quando o admin salva configurações. */
export function invalidateProxyCache(): void {
  cache = { at: 0, agent: null, url: null, config: null };
}

/**
 * Snapshot legível da config atual pra UI (sem senha). Lê o cache.
 * Usa Prisma direto pra evitar inconsistência se `cache` ainda não foi
 * populado nessa instância.
 */
export async function getProxySettings(): Promise<ProxySettingsDTO> {
  const row = await prisma.proxySettings.findUnique({ where: { id: 1 } });
  if (!row) {
    // Cria entrada inicial pra simplificar o admin (PATCH sempre acha o id=1).
    const created = await prisma.proxySettings.upsert({
      where: { id: 1 },
      update: {},
      create: { id: 1 },
    });
    return {
      protocol: (created.protocol === 'socks5' ? 'socks5' : 'http') as ProxyProtocol,
      host: created.host,
      port: created.port,
      username: created.username,
      hasPassword: !!created.password,
      active: created.active,
      provider: created.provider,
      updatedAt: created.updatedAt.toISOString(),
    };
  }
  return {
    protocol: (row.protocol === 'socks5' ? 'socks5' : 'http') as ProxyProtocol,
    host: row.host,
    port: row.port,
    username: row.username,
    hasPassword: !!row.password,
    active: row.active,
    provider: row.provider,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Dispara um probe HTTPS via o proxy atual. Default target = ipify
 * (devolve o IP visto do outro lado, perfeito pra confirmar que o tráfego
 * realmente saiu pelo proxy). Aceita target customizado pra "ping" de
 * servidor específico.
 */
export async function probeViaProxy(opts: {
  target?: string;
  timeoutMs?: number;
  /** Quando true, força usar a configuração GRAVADA (não a cache). */
  freshConfig?: boolean;
  /** Quando passa overrides aqui, ignora a config gravada — usado pelo
   *  endpoint "Testar" no admin pra validar valores antes de salvar. */
  override?: {
    protocol: ProxyProtocol;
    host: string;
    port: number;
    username: string | null;
    password: string | null;
  };
}): Promise<ProxyTestResult> {
  const target = opts.target ?? 'https://api.ipify.org?format=json';
  const timeoutMs = opts.timeoutMs ?? 8_000;

  let agent: Agent | null = null;
  if (opts.override) {
    // Merge: campos do override sobrescrevem o gravado, mas se username
    // OU password vierem null/undefined no override, a gente puxa do banco.
    // Isso faz o "Testar" do admin funcionar quando o user trocou host/port
    // mas não redigitou a senha (que já está gravada).
    const stored = await prisma.proxySettings.findUnique({ where: { id: 1 } });
    const merged = {
      protocol: opts.override.protocol,
      host: opts.override.host,
      port: opts.override.port,
      username:
        opts.override.username !== null && opts.override.username !== undefined
          ? opts.override.username
          : stored?.username ?? null,
      password:
        opts.override.password !== null && opts.override.password !== undefined
          ? opts.override.password
          : stored?.password ?? null,
    };
    const url = buildProxyUrl(merged);
    agent = buildAgent(url, merged.protocol);
  } else {
    if (opts.freshConfig) cache = { at: 0, agent: null, url: null, config: null };
    agent = await getProxyAgent();
  }
  if (!agent) {
    return {
      ok: false,
      latencyMs: null,
      status: null,
      observedRemoteIp: null,
      error: 'proxy desativado (ou config incompleta)',
    };
  }

  // Usamos `https.request` em vez de `fetch` porque o `fetch` nativo do
  // Node 22+ (undici) não aceita `agent: http.Agent` — só `dispatcher`
  // (interface diferente). Os pacotes `https-proxy-agent`/`socks-proxy-agent`
  // implementam http.Agent, então funcionam direto com `https.request`.
  return httpsRequestViaAgent(target, agent, timeoutMs, startedAtPerfNow());
}

function startedAtPerfNow(): number {
  return performance.now();
}

function httpsRequestViaAgent(
  target: string,
  agent: Agent,
  timeoutMs: number,
  startedAt: number,
): Promise<ProxyTestResult> {
  return new Promise((resolve) => {
    let parsed: URL;
    try {
      parsed = new URL(target);
    } catch {
      resolve({
        ok: false,
        latencyMs: null,
        status: null,
        observedRemoteIp: null,
        error: 'target URL inválido',
      });
      return;
    }
    const lib = parsed.protocol === 'http:' ? http : https;
    const req = lib.request(
      {
        agent,
        method: 'GET',
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'http:' ? 80 : 443),
        path: `${parsed.pathname || '/'}${parsed.search ?? ''}`,
        headers: {
          'user-agent': 'sCenter/1.0 (+https://github.com/silastammerik/scenter)',
          accept: 'application/json,*/*',
          host: parsed.host,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        const MAX_BODY = 32 * 1024; // 32KB é mais que suficiente pra ipify
        res.on('data', (chunk: Buffer) => {
          if (totalBytes < MAX_BODY) {
            chunks.push(chunk);
            totalBytes += chunk.length;
          }
        });
        res.on('end', () => {
          const elapsed = Math.round(performance.now() - startedAt);
          const body = Buffer.concat(chunks).toString('utf8');
          let observedRemoteIp: string | null = null;
          try {
            const ct = String(res.headers['content-type'] ?? '');
            if (ct.includes('application/json')) {
              const j = JSON.parse(body) as { ip?: string };
              if (typeof j?.ip === 'string') observedRemoteIp = j.ip;
            }
          } catch {
            /* body opcional */
          }
          const status = res.statusCode ?? 0;
          const ok = status >= 200 && status < 400;
          resolve({
            ok,
            latencyMs: elapsed,
            status,
            observedRemoteIp,
            error: ok ? null : `HTTP ${status}`,
          });
        });
        res.on('error', (err) => {
          resolve({
            ok: false,
            latencyMs: null,
            status: null,
            observedRemoteIp: null,
            error: err.message,
          });
        });
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error(`timeout após ${timeoutMs}ms`));
    });
    req.on('error', (err) => {
      resolve({
        ok: false,
        latencyMs: null,
        status: null,
        observedRemoteIp: null,
        error: err.message,
      });
    });
    req.end();
  });
}
