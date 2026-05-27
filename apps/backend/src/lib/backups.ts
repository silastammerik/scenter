/**
 * Persiste dados de backup do cPanel coletados pelo agent. Idempotente
 * por (serverId, source, runDate) — mesma data sobreescreve em vez de
 * duplicar.
 *
 * Status derivado:
 *   • `unknown`: itemsCount=0 (diretório vazio ou erro de coleta).
 *   • `partial`: skipped > 0.
 *   • `late`:    diretório mais recente > 36h (cliclo perdeu uma janela).
 *   • `ok`:      tem itens e skipped vazio.
 *
 * `failedCount` é estimado pela contagem do `lastSkipped` aplicada ao
 * dia MAIS RECENTE — cPanel não associa skipped users a dia específico,
 * é sempre o último ciclo. Pros dias anteriores ficamos com null
 * (não temos como recuperar).
 */
import { prisma } from '@/lib/prisma';

export interface CpanelBackupsPayload {
  history: Array<{
    date: string; // YYYY-MM-DD
    sizeBytes: number | null;
    itemsCount: number | null;
  }>;
  lastSkipped: string[];
  lastLogTail?: string | null;
  backupDir?: string;
  ageHours?: number | null;
}

/** Parse "YYYY-MM-DD" → Date em UTC à meia-noite. */
function parseRunDate(d: string): Date | null {
  const m = d.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  // Mesmo se a hora real do backup é 02:00 BRT, a "key" do run é o dia.
  return new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
}

export async function persistCpanelBackups(
  serverId: number,
  workspaceId: number,
  payload: CpanelBackupsPayload,
): Promise<{ upserted: number }> {
  const history = payload.history ?? [];
  if (history.length === 0) return { upserted: 0 };

  const skippedCount = payload.lastSkipped?.length ?? 0;
  const ageHours = payload.ageHours ?? null;
  const newestDate = history[0]?.date ?? null;

  let upserted = 0;
  for (const h of history) {
    const runDate = parseRunDate(h.date);
    if (!runDate) continue;

    const isNewest = h.date === newestDate;
    const items = h.itemsCount ?? 0;
    const failedNow = isNewest ? skippedCount : 0;

    // Status heuristic. Late só conta no MAIS recente — dias antigos
    // não têm "atraso", são histórico.
    let status: string;
    if (items === 0) {
      status = 'unknown';
    } else if (isNewest && ageHours != null && ageHours > 36) {
      status = 'late';
    } else if (failedNow > 0) {
      status = 'partial';
    } else {
      status = 'ok';
    }

    await prisma.backupRun.upsert({
      where: {
        serverId_source_runDate: {
          serverId,
          source: 'cpanel',
          runDate,
        },
      },
      create: {
        workspaceId,
        serverId,
        source: 'cpanel',
        status,
        runDate,
        startedAt: runDate,
        finishedAt: null,
        sizeBytes: h.sizeBytes != null ? BigInt(Math.round(h.sizeBytes)) : null,
        itemsCount: items,
        failedCount: isNewest ? failedNow : null,
        failedItemsJson:
          isNewest && skippedCount > 0 ? JSON.stringify(payload.lastSkipped) : null,
        errorSummary: null,
      },
      update: {
        status,
        sizeBytes: h.sizeBytes != null ? BigInt(Math.round(h.sizeBytes)) : null,
        itemsCount: items,
        failedCount: isNewest ? failedNow : null,
        failedItemsJson:
          isNewest && skippedCount > 0 ? JSON.stringify(payload.lastSkipped) : null,
      },
    });
    upserted++;
  }

  return { upserted };
}

/**
 * Persiste destinos de backup do cPanel. Diferente de runs (append-only
 * por data), aqui o conjunto vigente substitui o anterior pra esse server
 * — `enabled=false` ou removido do painel some da listagem. Estratégia:
 * upsert dos atuais + deleção dos órfãos.
 */
export interface CpanelDestinationsBag {
  destinations: Array<{
    id: string;
    name: string;
    type: string;
    enabled: boolean;
    config?: Record<string, unknown> | null;
  }>;
}

// ── JetBackup ────────────────────────────────────────────────────────────

interface JbSystemBag {
  variant?: 'jb5' | 'jb4';
  version?: string | null;
  jobsRaw?: unknown;
  destinationsRaw?: unknown;
  statisticsRaw?: unknown;
  /** Array de respostas `listBackups` (1 por job). */
  backupsRaw?: unknown[];
}

interface JbJobSummary {
  id: string;
  name: string;
  type: string; // 'backup', 'restore', 'replicate'…
  enabled: boolean;
  lastRunAt: Date | null;
  lastRunStatus: string | null; // 'success', 'failed', 'partial'…
  itemsCount: number | null;
}

interface JbDestSummary {
  id: string;
  name: string;
  type: string; // 's3', 'b2', 'ftp', 'local', 'rsync', 'sftp'…
  enabled: boolean;
}

function asArrayUnknown(v: unknown): Record<string, unknown>[] {
  if (Array.isArray(v)) return v as Record<string, unknown>[];
  return [];
}

function asObjU(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
}

/**
 * Parse `listBackupJobs` do JB5. Shape real confirmado num server:
 *   { data: { jobs: [{ _id, name, type, contains, last_run, last_completed,
 *                       disabled, running, schedules[], destination[] }] } }
 *
 * Status derivado da relação `last_completed >= last_run`:
 *   - last_completed >= last_run → ok
 *   - last_completed < last_run  → fail (último ciclo não fechou)
 *   - sem last_completed         → unknown
 *   - running=true               → running
 */
function parseJbJobs(raw: unknown): JbJobSummary[] {
  const root = asObjU(raw);
  const data = asObjU(root.data);
  const items = asArrayUnknown(data.jobs ?? data.items);
  const out: JbJobSummary[] = [];
  for (const j of items) {
    const id = String(j._id ?? j.id ?? '');
    if (!id) continue;
    const name = String(j.name ?? id);

    // type numérico → string human-friendly. Pelo shape real do JB5:
    //   1 = Accounts/Backup, 2 = Snapshot, 3 = Config, 4 = Directories.
    // Mantém label original quando type é string ou desconhecido.
    let type = typeof j.type === 'string' ? j.type : '';
    if (!type && typeof j.type === 'number') {
      type =
        { 1: 'accounts', 2: 'snapshot', 3: 'config', 4: 'directories' }[j.type as number] ??
        `type${j.type}`;
    }

    // disabled: pode vir como 0/1 ou bool. running: bool. Default enabled.
    const enabled = !(j.disabled === 1 || j.disabled === true);

    // Datas vêm em ISO (`2026-05-15T01:00:03+00:00`) ou epoch (legacy).
    const parseDt = (v: unknown): Date | null => {
      if (typeof v === 'number' && v > 0) return new Date(v * 1000);
      if (typeof v === 'string' && v) {
        const d = new Date(v);
        if (!Number.isNaN(d.getTime())) return d;
      }
      return null;
    };
    const lastRunAt = parseDt(j.last_run);
    const lastCompletedAt = parseDt(j.last_completed);

    let lastRunStatus: string | null;
    if (j.running === true) {
      lastRunStatus = 'running';
    } else if (lastRunAt && lastCompletedAt && lastCompletedAt >= lastRunAt) {
      lastRunStatus = 'ok';
    } else if (lastRunAt && !lastCompletedAt) {
      lastRunStatus = 'unknown';
    } else if (lastRunAt && lastCompletedAt && lastCompletedAt < lastRunAt) {
      // Última conclusão é anterior ao último start = ciclo falhou.
      lastRunStatus = 'fail';
    } else {
      lastRunStatus = null;
    }

    const itemsCount =
      typeof j.account_count === 'number'
        ? j.account_count
        : typeof j.items_count === 'number'
          ? j.items_count
          : null;
    out.push({ id, name, type, enabled, lastRunAt, lastRunStatus, itemsCount });
  }
  return out;
}

/**
 * Parse uma resposta de `listBackups` do JB5 → array de backup events,
 * cada um com timestamp. Shape esperado (confirmado parcialmente):
 *   { data: { backups: [{ _id, created, size, account, type, contains,
 *                          job_id, status, ... }] } }
 *
 * Tolerante a variações: alguns deployments usam `data.list`, alguns
 * usam timestamp em `time` em vez de `created`.
 */
interface JbBackupEvent {
  id: string;
  date: Date;
  sizeBytes: number | null;
  account: string | null;
  status: string;
}

function parseJbBackups(raw: unknown): JbBackupEvent[] {
  const root = asObjU(raw);
  const data = asObjU(root.data);
  const items = asArrayUnknown(data.backups ?? data.list ?? data.items);
  const out: JbBackupEvent[] = [];
  for (const b of items) {
    const id = String(b._id ?? b.id ?? '');
    if (!id) continue;
    let date: Date | null = null;
    const ts = b.created ?? b.time ?? b.date ?? null;
    if (typeof ts === 'number' && ts > 0) date = new Date(ts * 1000);
    else if (typeof ts === 'string' && ts) {
      const d = new Date(ts);
      if (!Number.isNaN(d.getTime())) date = d;
    }
    if (!date) continue;
    const size =
      typeof b.size === 'number' ? b.size : typeof b.size_bytes === 'number' ? b.size_bytes : null;
    // status num: 1=success, 2=failed (suposição; ajustar conforme dado real).
    let status = 'ok';
    if (typeof b.status === 'number') {
      status = { 1: 'ok', 2: 'fail', 3: 'partial' }[b.status] ?? 'unknown';
    } else if (typeof b.status === 'string') {
      const low = b.status.toLowerCase();
      if (low.includes('fail')) status = 'fail';
      else if (low.includes('partial')) status = 'partial';
    }
    out.push({
      id,
      date,
      sizeBytes: size,
      account: typeof b.account === 'string' ? b.account : null,
      status,
    });
  }
  return out;
}

function parseJbDestinations(raw: unknown): JbDestSummary[] {
  const root = asObjU(raw);
  const data = asObjU(root.data);
  const items = asArrayUnknown(data.destinations ?? data.items ?? root.destinations);
  return items
    .map((d): JbDestSummary | null => {
      const id = String(d._id ?? d.id ?? '');
      if (!id) return null;
      // Shape real do JB5: `type` é string ("S3", "FTP", "Local") + `type_name`
      // legível. Preferimos lowercase pra padronização.
      let type = typeof d.type === 'string' ? d.type.toLowerCase() : '';
      if (!type && typeof d.type === 'number') {
        type =
          { 1: 'local', 2: 'ftp', 3: 'sftp', 4: 's3', 5: 'b2', 6: 'rsync', 7: 'googledrive', 8: 'webdav', 9: 'dropbox', 10: 'onedrive' }[
            d.type as number
          ] ?? `type${d.type}`;
      }
      return {
        id,
        name: String(d.name ?? id),
        type,
        // JB5 retorna `disabled: false` no shape real → enabled = !disabled.
        enabled: d.disabled !== true,
      };
    })
    .filter((x): x is JbDestSummary => x !== null);
}

/**
 * Persiste dados de JetBackup. Usa as MESMAS tabelas do cPanel
 * (`BackupRun`, `BackupDestination`) com `source='jetbackup'` — assim
 * a matriz consolidada mostra TUDO num lugar, e o usuário com cPanel+JB
 * vê backup nativo + JB lado a lado na linha do server.
 *
 * Como o JB não expõe history-por-data trivialmente via `listJobs`, fazemos
 * uma run "do dia" baseada no `last_run` de cada job. Isso significa: 1
 * server com 3 backups jobs no mesmo dia vira 1 BackupRun com itemsCount
 * = soma. Status agregado pela pior severidade entre os jobs.
 */
export async function persistJetBackup(
  serverId: number,
  workspaceId: number,
  bag: JbSystemBag,
): Promise<{ runs: number; destinations: number }> {
  const jobs = parseJbJobs(bag.jobsRaw);
  const dests = parseJbDestinations(bag.destinationsRaw);

  // Estratégia: agrega TUDO num map por dia (YYYY-MM-DD UTC). Fontes:
  //   1. `backupsRaw[]` — cada entrada = backup individual (granularidade alta).
  //   2. Jobs com `lastRunAt` — fallback se backupsRaw veio vazio.
  // Pra cada dia, conta items, soma size, agrega status pela pior severidade.
  type DayAgg = {
    date: Date;
    items: number;
    totalBytes: number;
    statuses: string[];
    failed: string[];
  };
  const byDay = new Map<string, DayAgg>();
  const ensureDay = (d: Date): DayAgg => {
    const ymd = d.toISOString().slice(0, 10);
    let agg = byDay.get(ymd);
    if (!agg) {
      agg = {
        date: new Date(`${ymd}T00:00:00Z`),
        items: 0,
        totalBytes: 0,
        statuses: [],
        failed: [],
      };
      byDay.set(ymd, agg);
    }
    return agg;
  };

  // Fonte primária: backupsRaw[] (1 entrada por listBackups por job).
  for (const bk of bag.backupsRaw ?? []) {
    const events = parseJbBackups(bk);
    for (const ev of events) {
      const agg = ensureDay(ev.date);
      agg.items++;
      if (ev.sizeBytes != null) agg.totalBytes += ev.sizeBytes;
      agg.statuses.push(ev.status);
      if (ev.status === 'fail' || ev.status === 'partial') {
        if (ev.account) agg.failed.push(ev.account);
      }
    }
  }

  // Fallback: se `backupsRaw` veio vazio (job nunca rodou listBackups OU
  // JB filtrou tudo), pelo menos cria 1 entry pelo `lastRunAt` de cada
  // job que rodou — assim o user vê "rodou ontem" no heatmap mesmo sem
  // granularidade fina.
  if (byDay.size === 0) {
    for (const j of jobs) {
      if (!j.lastRunAt) continue;
      const agg = ensureDay(j.lastRunAt);
      agg.items += j.itemsCount ?? 1;
      agg.statuses.push(j.lastRunStatus ?? 'unknown');
      if (j.lastRunStatus === 'fail' || j.lastRunStatus === 'partial') {
        agg.failed.push(j.name);
      }
    }
  }

  let runs = 0;
  for (const [, agg] of byDay) {
    let status: string;
    if (agg.statuses.some((s) => s === 'fail')) status = 'fail';
    else if (agg.statuses.some((s) => s === 'partial')) status = 'partial';
    else if (agg.statuses.some((s) => s === 'running')) status = 'unknown';
    else if (agg.statuses.every((s) => s === 'ok')) status = 'ok';
    else if (agg.statuses.length === 0) status = 'unknown';
    else status = 'unknown';

    await prisma.backupRun.upsert({
      where: {
        serverId_source_runDate: {
          serverId,
          source: 'jetbackup',
          runDate: agg.date,
        },
      },
      create: {
        workspaceId,
        serverId,
        source: 'jetbackup',
        status,
        runDate: agg.date,
        startedAt: agg.date,
        finishedAt: null,
        sizeBytes: agg.totalBytes > 0 ? BigInt(Math.round(agg.totalBytes)) : null,
        itemsCount: agg.items > 0 ? agg.items : null,
        failedCount: agg.failed.length || null,
        failedItemsJson: agg.failed.length > 0 ? JSON.stringify(agg.failed.slice(0, 50)) : null,
        errorSummary: null,
      },
      update: {
        status,
        sizeBytes: agg.totalBytes > 0 ? BigInt(Math.round(agg.totalBytes)) : null,
        itemsCount: agg.items > 0 ? agg.items : null,
        failedCount: agg.failed.length || null,
        failedItemsJson: agg.failed.length > 0 ? JSON.stringify(agg.failed.slice(0, 50)) : null,
      },
    });
    runs++;
  }

  // Destinations: upsert + remove órfãos. Mesma pattern do cPanel.
  const incomingIds = new Set<string>();
  for (const d of dests) {
    incomingIds.add(d.id);
    await prisma.backupDestination.upsert({
      where: {
        serverId_source_externalId: {
          serverId,
          source: 'jetbackup',
          externalId: d.id,
        },
      },
      create: {
        workspaceId,
        serverId,
        source: 'jetbackup',
        externalId: d.id,
        name: d.name,
        type: d.type,
        enabled: d.enabled,
        configJson: null,
      },
      update: {
        name: d.name,
        type: d.type,
        enabled: d.enabled,
      },
    });
  }
  const stale = await prisma.backupDestination.findMany({
    where: { serverId, source: 'jetbackup' },
    select: { id: true, externalId: true },
  });
  const toDelete = stale.filter((s) => !incomingIds.has(s.externalId)).map((s) => s.id);
  if (toDelete.length > 0) {
    await prisma.backupDestination.deleteMany({ where: { id: { in: toDelete } } });
  }

  return { runs, destinations: dests.length };
}

export async function persistCpanelDestinations(
  serverId: number,
  workspaceId: number,
  bag: CpanelDestinationsBag,
): Promise<{ kept: number; removed: number }> {
  const incomingIds = new Set<string>();
  for (const d of bag.destinations) {
    incomingIds.add(d.id);
    await prisma.backupDestination.upsert({
      where: {
        serverId_source_externalId: {
          serverId,
          source: 'cpanel',
          externalId: d.id,
        },
      },
      create: {
        workspaceId,
        serverId,
        source: 'cpanel',
        externalId: d.id,
        name: d.name,
        type: d.type,
        enabled: d.enabled,
        configJson: d.config ? JSON.stringify(d.config) : null,
      },
      update: {
        name: d.name,
        type: d.type,
        enabled: d.enabled,
        configJson: d.config ? JSON.stringify(d.config) : null,
      },
    });
  }

  // Remove destinos órfãos (não vieram no payload atual = removidos do WHM).
  const stale = await prisma.backupDestination.findMany({
    where: { serverId, source: 'cpanel' },
    select: { id: true, externalId: true },
  });
  let removed = 0;
  const toDelete = stale.filter((s) => !incomingIds.has(s.externalId)).map((s) => s.id);
  if (toDelete.length > 0) {
    const r = await prisma.backupDestination.deleteMany({
      where: { id: { in: toDelete } },
    });
    removed = r.count;
  }
  return { kept: bag.destinations.length, removed };
}
