/**
 * Inventário completo de pacotes instalados (POST /api/agent/inventory).
 *
 * O agent manda a lista só quando ela muda, num corpo compacto:
 *   { hash, manager, osId, osVersionId, osPrettyName,
 *     packages: [[nome, versão, arch, pacoteFonte?, versãoFonte?], …] }
 *
 * Fica 1 linha por servidor (`ServerPackageInventory`). As fontes de
 * vulnerabilidade leem daqui via `loadInventory`.
 */

import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import type { InstalledPackage, ServerInventory } from '@/lib/vuln/types';

/** Teto generoso: um servidor cheio tem ~3–5 mil pacotes. */
export const MAX_INVENTORY_PACKAGES = 20_000;

const field = z.string().max(256);

export const inventorySchema = z.object({
  hash: z.string().regex(/^[a-f0-9]{32,64}$/),
  manager: z.enum(['dpkg', 'rpm', 'apk']),
  osId: z.string().max(64).nullable().optional(),
  osVersionId: z.string().max(64).nullable().optional(),
  osPrettyName: z.string().max(255).nullable().optional(),
  packages: z
    .array(z.array(field.nullable()).min(2).max(5))
    .min(1)
    .max(MAX_INVENTORY_PACKAGES),
});

export type InventoryPayload = z.infer<typeof inventorySchema>;

type PackageRow = Array<string | null>;

/** Linhas compactas → pacotes. Ignora linha sem nome ou versão. */
export function rowsToPackages(rows: PackageRow[]): InstalledPackage[] {
  const out: InstalledPackage[] = [];
  for (const row of rows) {
    const [name, version, arch, source, sourceVersion] = row;
    if (!name || !version) continue;
    out.push({
      name,
      version,
      arch: arch || null,
      source: source && source !== name ? source : null,
      sourceVersion: sourceVersion && sourceVersion !== version ? sourceVersion : null,
    });
  }
  return out;
}

export async function storeInventory(
  serverId: number,
  payload: InventoryPayload,
): Promise<{ changed: boolean; packageCount: number }> {
  const previous = await prisma.serverPackageInventory.findUnique({
    where: { serverId },
    select: { hash: true },
  });
  const packageCount = rowsToPackages(payload.packages).length;
  const data = {
    hash: payload.hash,
    manager: payload.manager,
    osId: payload.osId ?? null,
    osVersionId: payload.osVersionId ?? null,
    osPrettyName: payload.osPrettyName ?? null,
    packageCount,
    packagesJson: JSON.stringify(payload.packages),
    collectedAt: new Date(),
  };
  await prisma.serverPackageInventory.upsert({
    where: { serverId },
    create: { serverId, ...data },
    update: data,
  });
  return { changed: previous?.hash !== payload.hash, packageCount };
}

export async function loadInventory(
  serverId: number,
): Promise<{ inventory: ServerInventory; hash: string } | null> {
  const row = await prisma.serverPackageInventory.findUnique({ where: { serverId } });
  if (!row) return null;
  let rows: PackageRow[];
  try {
    rows = JSON.parse(row.packagesJson) as PackageRow[];
  } catch {
    return null;
  }
  return {
    hash: row.hash,
    inventory: {
      manager: row.manager,
      os: { id: row.osId, versionId: row.osVersionId, prettyName: row.osPrettyName },
      packages: rowsToPackages(rows),
    },
  };
}
