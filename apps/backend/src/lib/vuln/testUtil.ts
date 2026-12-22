/**
 * Apoio dos testes das fontes de vulnerabilidade: troca o `fetch` global
 * por um roteador que grava cada requisição e nunca toca a rede.
 */

import { readFileSync } from 'node:fs';
import { setSleepForTests } from '@/lib/vuln/http';

export interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}

export type MockHandler = (req: RecordedRequest) => Response | Promise<Response>;

export interface FetchMock {
  requests: RecordedRequest[];
  sleeps: number[];
  restore(): void;
}

export function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

/** Instala o mock. Chame `restore()` no fim do teste. */
export function mockFetch(handler: MockHandler): FetchMock {
  const original = globalThis.fetch;
  const requests: RecordedRequest[] = [];
  const sleeps: number[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const req: RecordedRequest = {
      url: typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url,
      method: init?.method ?? 'GET',
      headers,
      body: typeof init?.body === 'string' ? init.body : null,
    };
    requests.push(req);
    return handler(req);
  }) as typeof fetch;
  setSleepForTests(async (ms) => {
    sleeps.push(ms);
  });
  return {
    requests,
    sleeps,
    restore() {
      globalThis.fetch = original;
      setSleepForTests(null);
    },
  };
}

export function loadFixture<T>(name: string): T {
  return JSON.parse(
    readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), 'utf8'),
  ) as T;
}
