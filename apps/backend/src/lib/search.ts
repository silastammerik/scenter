// Busca global do workspace — servidores + contas/domínios (do último snapshot
// de cada servidor). Tudo scoped por workspaceId. Navegação (pular pra seções)
// é resolvida no front, não precisa do backend.

import { prisma } from '@/lib/prisma';

export interface SearchServerHit {
  id: string; // publicId
  label: string;
  hostname: string;
  group: string | null;
}

export interface SearchAccountHit {
  user: string;
  domain: string;
  serverId: string; // publicId do servidor dono
  serverLabel: string;
}

export interface SearchResults {
  servers: SearchServerHit[];
  accounts: SearchAccountHit[];
}

const MAX_SERVERS = 8;
const MAX_ACCOUNTS = 12;

export async function searchWorkspace(wid: number, qRaw: string): Promise<SearchResults> {
  const q = qRaw.trim();
  if (q.length < 2) return { servers: [], accounts: [] };

  // ── Servidores ──────────────────────────────────────────────────────
  const serverRows = await prisma.server.findMany({
    where: {
      workspaceId: wid,
      OR: [
        { label: { contains: q, mode: 'insensitive' } },
        { hostname: { contains: q, mode: 'insensitive' } },
        { group: { contains: q, mode: 'insensitive' } },
        { username: { contains: q, mode: 'insensitive' } },
      ],
    },
    select: { publicId: true, label: true, hostname: true, group: true },
    orderBy: { label: 'asc' },
    take: MAX_SERVERS,
  });

  // ── Contas / domínios ───────────────────────────────────────────────
  // Último snapshot (qualquer source) por servidor que tenha accountsJson.
  const snaps = await prisma.snapshot.findMany({
    where: { workspaceId: wid, accountsJson: { not: null } },
    orderBy: { collectedAt: 'desc' },
    distinct: ['serverId'],
    select: { serverId: true, accountsJson: true },
  });

  const srvMap = new Map<number, { publicId: string; label: string }>();
  if (snaps.length > 0) {
    const rows = await prisma.server.findMany({
      where: { id: { in: snaps.map((s) => s.serverId) }, workspaceId: wid },
      select: { id: true, publicId: true, label: true },
    });
    for (const r of rows) srvMap.set(r.id, { publicId: r.publicId, label: r.label });
  }

  const ql = q.toLowerCase();
  const accounts: SearchAccountHit[] = [];
  outer: for (const snap of snaps) {
    const srv = srvMap.get(snap.serverId);
    if (!srv || !snap.accountsJson) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(snap.accountsJson);
    } catch {
      continue;
    }
    if (!Array.isArray(parsed)) continue;
    for (const a of parsed as Array<Record<string, unknown>>) {
      const user = typeof a.user === 'string' ? a.user : '';
      const domain = typeof a.domain === 'string' ? a.domain : '';
      if (!user && !domain) continue;
      if (user.toLowerCase().includes(ql) || domain.toLowerCase().includes(ql)) {
        accounts.push({ user, domain, serverId: srv.publicId, serverLabel: srv.label });
        if (accounts.length >= MAX_ACCOUNTS) break outer;
      }
    }
  }

  return {
    servers: serverRows.map((s) => ({
      id: s.publicId,
      label: s.label,
      hostname: s.hostname,
      group: s.group,
    })),
    accounts,
  };
}
