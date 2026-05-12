/**
 * Parsers das saídas de `plesk db` que o agent embute no `pleskRaw` do
 * heartbeat. Cada query do agent vem como array de arrays de strings
 * (linha → colunas), exatamente na ordem definida no SELECT.
 *
 * IMPORTANTE: a ordem dos campos depende da query no agent.sh. Se alterar
 * o SELECT lá, ajuste aqui também.
 */
import type { DnsZone, ServerAccountSnapshot } from '@repo/types';

export interface PleskRawBag {
  version?: string | null;
  /** SELECT d.id, d.name, c.email, c.login, d.cr_date, d.real_size, d.status FROM domains d LEFT JOIN clients c ... */
  subscriptions?: Array<Array<string | null>>;
  /** SELECT name, displayName, serial FROM dns_zone WHERE type='master' */
  dnsZones?: Array<Array<string | null>>;
}

export interface PleskSnapshot {
  version: string | null;
  accounts: ServerAccountSnapshot[];
  /** Soma de disco usado em MB (agrega real_size das subscriptions). */
  diskUsedMB: number;
  /** Soma de bandwidth (traf_bytes convertido pra MB). Pode ser 0 — Plesk
   * não computa traffic a cada minuto, só periodicamente. */
  bandwidthMB: number;
  dnsZones: DnsZone[];
}

function isCell(c: unknown): c is string | null {
  return c === null || typeof c === 'string';
}

function asCells(row: unknown): Array<string | null> | null {
  if (!Array.isArray(row)) return null;
  // Cada célula deve ser string ou null (vide rows_to_json do agent).
  if (!row.every(isCell)) return null;
  return row as Array<string | null>;
}

function asRows(v: unknown): Array<Array<string | null>> {
  if (!Array.isArray(v)) return [];
  const out: Array<Array<string | null>> = [];
  for (const r of v) {
    const cells = asCells(r);
    if (cells) out.push(cells);
  }
  return out;
}

function toNum(v: string | null | undefined): number {
  if (v == null || v === '') return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function emptyToNull(v: string | null | undefined): string | null {
  if (v == null) return null;
  const t = v.trim();
  return t === '' || t === 'NULL' ? null : t;
}

/** Plesk armazena `cr_date` como DATE (YYYY-MM-DD). Convertemos pra ISO se
 * possível; caso contrário devolvemos o valor cru. */
function toIsoDate(v: string | null | undefined): string | null {
  const raw = emptyToNull(v);
  if (!raw) return null;
  // Já vem no formato "YYYY-MM-DD" — Date(string) interpreta como UTC.
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toISOString();
}

export function parsePleskRaw(bag: PleskRawBag): PleskSnapshot {
  const accounts: ServerAccountSnapshot[] = [];
  let diskBytes = 0;

  for (const row of asRows(bag.subscriptions)) {
    // [id, name, email, login, cr_date, real_size, status]
    const domain = emptyToNull(row[1]) ?? '';
    if (!domain) continue;
    const email = emptyToNull(row[2]);
    const login = emptyToNull(row[3]);
    const startDate = toIsoDate(row[4]);
    const realSize = toNum(row[5]);
    const status = toNum(row[6]);

    diskBytes += realSize;
    // traf_bytes não existe em domains no Plesk 18 — bandwidth fica 0 até
    // mapearmos via domainstat ou outra fonte.

    accounts.push({
      // Plesk: "user" não existe como em cPanel — usamos login do cliente
      // ou cai pro próprio domínio se a subscription não tem owner.
      user: login ?? domain,
      domain,
      diskUsedMB: Math.round(realSize / 1024 / 1024),
      bandwidthMB: 0,
      plan: null, // require join com PlansItems — v2
      startDate,
      email,
      ip: null,
      partition: null,
      // Plesk status: 0 = active; outros valores indicam diferentes formas
      // de suspensão (admin, owner, expired). Tratamos qualquer != 0 como
      // suspenso.
      suspended: status !== 0,
      suspendReason: status !== 0 ? `status=${status}` : null,
      theme: null,
      inodesUsed: null,
    });
  }

  const dnsZones: DnsZone[] = [];
  for (const row of asRows(bag.dnsZones)) {
    // [name, displayName, serial]
    const domain = emptyToNull(row[1]) ?? emptyToNull(row[0]);
    if (!domain) continue;
    dnsZones.push({
      domain,
      serial: emptyToNull(row[2]),
    });
  }

  return {
    version: emptyToNull(bag.version ?? null),
    accounts,
    diskUsedMB: Math.round(diskBytes / 1024 / 1024),
    bandwidthMB: 0,
    dnsZones,
  };
}
