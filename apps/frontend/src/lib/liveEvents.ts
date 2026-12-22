/**
 * Uma única conexão SSE (`/api/events`) por aba, compartilhada por todos os
 * hooks.
 *
 * Em HTTP/1.1 o navegador só abre 6 conexões por site e cada EventSource
 * ocupa uma pra sempre. Com um EventSource por hook, a home sozinha usava as 6
 * e toda chamada seguinte à API ficava presa na fila. Instalação self-hosted
 * sem HTTPS/HTTP2 na frente cai exatamente nesse caso.
 */
import { getStoredToken } from '@/lib/auth';

const API_BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');
const RETRY_MS = 10_000;

const EVENT_TYPES = [
  'snapshot:created',
  'server:created',
  'server:updated',
  'server:deleted',
  'alerts:changed',
  'activity:created',
] as const;
export type LiveEventType = (typeof EVENT_TYPES)[number];

interface Subscriber {
  handlers: Partial<Record<LiveEventType, () => void>>;
  onStatus?: (connected: boolean) => void;
}

const subscribers = new Set<Subscriber>();
let source: EventSource | null = null;
let sourceToken: string | null = null;
let connected = false;
let retryTimer: number | null = null;

function setConnected(next: boolean): void {
  connected = next;
  for (const s of [...subscribers]) s.onStatus?.(next);
}

function disconnect(): void {
  if (retryTimer != null) window.clearTimeout(retryTimer);
  retryTimer = null;
  source?.close();
  source = null;
  sourceToken = null;
  connected = false;
}

function connect(): void {
  const token = getStoredToken();
  if (!token) return;
  if (source && source.readyState !== EventSource.CLOSED && sourceToken === token) return;
  disconnect();

  const es = new EventSource(
    `${API_BASE || location.origin}/api/events?token=${encodeURIComponent(token)}`,
  );
  source = es;
  sourceToken = token;
  es.onopen = () => setConnected(true);
  es.onerror = () => {
    setConnected(false);
    // Queda de rede: o EventSource reconecta sozinho. Recusa do servidor
    // (token vencido, 502) fecha de vez: tenta de novo com o token atual.
    if (es.readyState === EventSource.CLOSED && retryTimer == null) {
      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        if (subscribers.size > 0) connect();
      }, RETRY_MS);
    }
  };
  for (const type of EVENT_TYPES) {
    es.addEventListener(type, () => {
      for (const s of [...subscribers]) s.handlers[type]?.();
    });
  }
}

/** Assina eventos ao vivo; devolve a função que cancela. */
export function subscribeLive(
  handlers: Subscriber['handlers'],
  onStatus?: Subscriber['onStatus'],
): () => void {
  const sub: Subscriber = { handlers, onStatus };
  subscribers.add(sub);
  connect();
  if (connected) onStatus?.(true);
  return () => {
    subscribers.delete(sub);
    if (subscribers.size === 0) disconnect();
  };
}
