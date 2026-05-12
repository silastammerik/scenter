import { randomBytes } from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import type {
  AgentTaskClaim,
  AgentTaskCompletion,
  AgentToolName,
} from '@repo/types';
import { prisma } from '@/lib/prisma';
import { invalidate } from '@/lib/cache';
import { eventBus } from '@/lib/eventBus';
import { parseWhmRaw, type WhmRawBag } from '@/lib/whmParsers';
import { parsePleskRaw, type PleskRawBag } from '@/lib/pleskParsers';
import { evaluateAllRules, type RuleContext } from '@/lib/alertRules';
import { reconcileAlerts } from '@/lib/alerts';
import { NotFoundError, ValidationError } from '@/lib/errors';

const router = Router();

export function generateAgentToken(): string {
  return `sct_agent_${randomBytes(24).toString('base64url')}`;
}

// Resolves the Server bound to the agent token in the X-Scenter-Agent header.
// Throws 404 (instead of 401) on miss to avoid leaking which tokens exist.
async function authenticateAgent(req: Request) {
  const token = (req.headers['x-scenter-agent'] ?? '') as string;
  if (!token) throw new NotFoundError('agent token ausente');
  const server = await prisma.server.findUnique({ where: { agentToken: token } });
  if (!server) throw new NotFoundError('agent token inválido');
  return server;
}

const heartbeatSchema = z.object({
  agentVersion: z.string().max(40),
  hostname: z.string().max(255),
  osRelease: z.string().max(255).nullable().optional(),
  kernel: z.string().max(255).nullable().optional(),
  uptimeSec: z.number().int().nonnegative().nullable().optional(),
  loadAvg1: z.number().nullable().optional(),
  loadAvg5: z.number().nullable().optional(),
  loadAvg15: z.number().nullable().optional(),
  cpuModel: z.string().max(255).nullable().optional(),
  cpuCores: z.number().int().nonnegative().nullable().optional(),
  cpuMHz: z.number().nullable().optional(),
  cpuPct: z.number().min(0).max(100).nullable().optional(),
  ramTotalKB: z.number().int().nonnegative().nullable().optional(),
  ramUsedKB: z.number().int().nonnegative().nullable().optional(),
  ramCachedKB: z.number().int().nonnegative().nullable().optional(),
  swapTotalKB: z.number().int().nonnegative().nullable().optional(),
  swapUsedKB: z.number().int().nonnegative().nullable().optional(),
  // fdMax is LONG_MAX on modern kernels — too big for Int32. Treat anything
  // huge as "unlimited" → null.
  fdUsed: z.number().int().nonnegative().max(2_000_000_000).nullable().optional(),
  fdMax: z
    .number()
    .nonnegative()
    .nullable()
    .optional()
    .transform((v) => (v != null && v < 2_000_000_000 ? Math.floor(v) : null)),
  pingLatencyMs: z.number().nonnegative().nullable().optional(),
  connCount: z.number().int().nonnegative().nullable().optional(),
  sshSessions: z.number().int().nonnegative().nullable().optional(),
  filesystems: z
    .array(
      z.object({
        mount: z.string().max(255),
        fs: z.string().max(64),
        totalKB: z.number().int().nonnegative(),
        usedKB: z.number().int().nonnegative(),
        inodesTotal: z.number().int().nonnegative().nullable(),
        inodesUsed: z.number().int().nonnegative().nullable(),
      }),
    )
    .max(50)
    .default([]),
  interfaces: z
    .array(
      z.object({
        name: z.string().max(40),
        rxBytes: z.number().int().nonnegative(),
        txBytes: z.number().int().nonnegative(),
      }),
    )
    .max(50)
    .default([]),
  processes: z
    .array(
      z.object({
        pid: z.number().int(),
        ppid: z.number().int(),
        user: z.string().max(40),
        cpuPct: z.number(),
        memPct: z.number(),
        rssKB: z.number().int().nonnegative(),
        cmd: z.string().max(500),
      }),
    )
    .max(100)
    .default([]),
  diskstats: z
    .array(
      z.object({
        device: z.string().max(40),
        readsCompleted: z.number().int().nonnegative(),
        writesCompleted: z.number().int().nonnegative(),
        sectorsRead: z.number().int().nonnegative(),
        sectorsWritten: z.number().int().nonnegative(),
      }),
    )
    .max(50)
    .default([]),
  mdadm: z
    .array(
      z.object({
        name: z.string().max(40),
        state: z.string().max(40),
        level: z.string().max(40).nullable(),
        members: z.array(z.string()).max(50),
      }),
    )
    .max(20)
    .default([]),
  panels: z
    .array(
      z.object({
        kind: z.enum(['cpanel', 'plesk', 'directadmin']),
        version: z.string().max(80).nullable(),
        port: z.number().int().min(1).max(65535).nullable(),
      }),
    )
    .max(10)
    .default([]),
  // Raw whmapi1 outputs the agent collected locally. We accept any unknown
  // payload — parsers handle malformed responses gracefully. Agent sends null
  // when cPanel isn't installed locally.
  whmRaw: z.record(z.unknown()).nullable().optional(),
  // Saída de `plesk db` que o agent coleta localmente. Mesmo formato do
  // whmRaw — backend reparseia. Null quando o host não é Plesk.
  pleskRaw: z.record(z.unknown()).nullable().optional(),
  // Resultado do checklist de segurança. Agent só emite a cada ~10min — nos
  // heartbeats intermediários vem null e mantemos o último armazenado.
  securityAudit: z
    .object({
      collectedAt: z.string(),
      version: z.number().int(),
      checks: z
        .array(
          z.object({
            id: z.string().max(64),
            label: z.string().max(120),
            severity: z.enum(['high', 'medium', 'low']),
            status: z.enum(['pass', 'fail', 'warn', 'unknown']),
            found: z.string().max(500).nullable(),
            expected: z.string().max(120).nullable(),
            detail: z.string().max(500).nullable().optional(),
          }),
        )
        .max(50),
    })
    .nullable()
    .optional(),
  // Serviços systemd enabled — usado quando não há `whm` (Plesk/agent-only).
  // Backend usa essa lista pra popular `servicesJson` no Snapshot quando
  // whm não preencheu.
  systemdServices: z
    .array(
      z.object({
        name: z.string().max(200),
        running: z.boolean(),
        installed: z.boolean(),
        monitored: z.boolean(),
      }),
    )
    .max(500)
    .optional()
    .default([]),
  // Lista de pacotes pendentes (cache leve a cada 1h, refresh 24h). Null
  // entre janelas — backend mantém o último válido por trás de uma query
  // dedicada.
  packageUpdates: z
    .object({
      collectedAt: z.string(),
      lastRefreshedAt: z.string().nullable(),
      manager: z.enum(['apt', 'dnf', 'yum', 'zypper', 'unknown']),
      distro: z.string().max(80).nullable(),
      updates: z
        .array(
          z.object({
            name: z.string().max(200),
            current: z.string().max(120).nullable(),
            available: z.string().max(120),
            repo: z.string().max(120).nullable(),
            security: z.boolean(),
          }),
        )
        .max(5000),
      error: z.string().max(500).nullable(),
    })
    .nullable()
    .optional(),
});

router.post('/heartbeat', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await authenticateAgent(req);
    const parsed = heartbeatSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError('payload inválido', parsed.error.flatten());
    const h = parsed.data;

    // If the agent collected WHM data locally (whmapi1), parse it into the
    // same domain shape the external collector produces. Same Snapshot row,
    // source still = 'agent' — but the WHM-side columns are now populated.
    const whm = h.whmRaw ? parseWhmRaw(h.whmRaw as WhmRawBag) : null;
    // Plesk: queries SQL locais via `plesk db`. Mapeia pros mesmos campos
    // do Snapshot (accounts, dnsZones, etc) — UI não diferencia.
    const plesk = h.pleskRaw ? parsePleskRaw(h.pleskRaw as PleskRawBag) : null;

    // Agregados: whm tem prioridade quando ambos existem (caso teórico de
    // cPanel+Plesk no mesmo host — improvável mas defensivo).
    const accountsTotal = whm?.accounts.length ?? plesk?.accounts.length ?? null;
    const diskUsedMB =
      whm?.accounts.reduce((s, a) => s + (a.diskUsedMB || 0), 0) ??
      plesk?.diskUsedMB ??
      null;
    const bandwidthMB =
      whm?.accounts.reduce((s, a) => s + (a.bandwidthMB || 0), 0) ??
      plesk?.bandwidthMB ??
      null;

    await prisma.snapshot.create({
      data: {
        serverId: server.id,
        source: 'agent',
        hostname: h.hostname,
        osRelease: h.osRelease ?? null,
        kernel: h.kernel ?? null,
        // loadAvg: prefer agent (always present), fall back to whmRaw
        loadAvg1: h.loadAvg1 ?? whm?.loadAvg.one ?? null,
        loadAvg5: h.loadAvg5 ?? whm?.loadAvg.five ?? null,
        loadAvg15: h.loadAvg15 ?? whm?.loadAvg.fifteen ?? null,
        ramTotalKB: h.ramTotalKB ?? null,
        ramUsedKB: h.ramUsedKB ?? null,
        ramCachedKB: h.ramCachedKB ?? null,
        swapTotalKB: h.swapTotalKB ?? null,
        swapUsedKB: h.swapUsedKB ?? null,
        cpuModel: h.cpuModel ?? null,
        cpuCores: h.cpuCores ?? null,
        cpuMHz: h.cpuMHz ?? null,
        cpuPct: h.cpuPct ?? null,
        uptimeSec: h.uptimeSec ?? null,
        fdUsed: h.fdUsed ?? null,
        fdMax: h.fdMax ?? null,
        pingLatencyMs: h.pingLatencyMs ?? null,
        connCount: h.connCount ?? null,
        sshSessions: h.sshSessions ?? null,
        filesystemsJson: JSON.stringify(h.filesystems),
        interfacesJson: JSON.stringify(h.interfaces),
        processesJson: JSON.stringify(h.processes),
        diskstatsJson: JSON.stringify(h.diskstats),
        mdadmJson: JSON.stringify(h.mdadm),
        panelsJson: JSON.stringify(h.panels),
        // Segurança: persiste só quando o agent envia (a cada ~10min). Demais
        // heartbeats deixam null — última leitura válida é buscada via query.
        securityJson: h.securityAudit ? JSON.stringify(h.securityAudit) : null,
        // Pacotes pendentes: persiste só quando o agent envia (cache 1h).
        packageUpdatesJson: h.packageUpdates ? JSON.stringify(h.packageUpdates) : null,
        // WHM/Plesk-side columns — populated quando whmapi1 ou plesk db
        // estiveram disponíveis localmente. As colunas exclusivas de cPanel
        // (services, ips, php, backups, autossl, resellers, mailQueue) ficam
        // null no caso Plesk até implementarmos parsers equivalentes.
        cpanelVersion: whm?.cpanelVersion ?? null,
        accountsTotal,
        diskUsedMB,
        bandwidthMB,
        accountsJson: whm
          ? JSON.stringify(whm.accounts)
          : plesk
            ? JSON.stringify(plesk.accounts)
            : null,
        // Services: prioriza whm (cPanel via WHM API ou whmRaw local).
        // Fallback pra systemd quando não tem WHM (Plesk, agent-only).
        servicesJson: whm
          ? JSON.stringify(whm.services)
          : h.systemdServices && h.systemdServices.length > 0
            ? JSON.stringify(h.systemdServices)
            : null,
        ipsJson: whm ? JSON.stringify(whm.ips) : null,
        phpVersionsJson: whm ? JSON.stringify(whm.phpVersions) : null,
        cpanelFeaturesCount: whm?.cpanelFeaturesCount ?? null,
        backupsJson: whm ? JSON.stringify(whm.backups) : null,
        certsJson: whm ? JSON.stringify(whm.certs) : null,
        autosslProblemsJson: whm ? JSON.stringify(whm.autosslProblems) : null,
        resellersJson: whm ? JSON.stringify(whm.resellers) : null,
        mailQueueSize: whm?.mailQueueSize ?? null,
        dnsZonesJson: whm
          ? JSON.stringify(whm.dnsZones)
          : plesk
            ? JSON.stringify(plesk.dnsZones)
            : null,
      },
    });

    // `lastCheckedAt` reflects the most recent successful collection from
    // ANY source. When the agent ships WHM data locally (whmRaw), the user
    // may have no external token at all — `runCollection` skips, and without
    // this update `lastCheckedAt` would stay null forever.
    const now = new Date();
    await prisma.server.update({
      where: { id: server.id },
      data: {
        agentLastSeen: now,
        agentVersion: h.agentVersion,
        lastCheckedAt: now,
      },
    });

    // ── Threshold engine: avalia regras e reconcile alertas ───────────────
    //
    // Dados que precisam do "último válido" (security/packageUpdates) são
    // lidos do banco — o heartbeat atual pode trazer null nesses campos
    // (cadência de 10min/1h respectivamente). Se ler null e passar pra
    // engine, a regra "resolveria" os alertas incorretamente.
    try {
      const latestSec = await prisma.snapshot.findFirst({
        where: { serverId: server.id, source: 'agent', securityJson: { not: null } },
        orderBy: { collectedAt: 'desc' },
        select: { securityJson: true },
      });
      const latestPkg = await prisma.snapshot.findFirst({
        where: { serverId: server.id, source: 'agent', packageUpdatesJson: { not: null } },
        orderBy: { collectedAt: 'desc' },
        select: { packageUpdatesJson: true },
      });
      const ruleCtx: RuleContext = {
        // Snapshot mínimo necessário pras regras — só os campos lidos por
        // `alertRules.ts`. Cast porque construímos apenas o subset.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        snapshot: {
          filesystems: h.filesystems,
          ramTotalKB: h.ramTotalKB ?? null,
          ramUsedKB: h.ramUsedKB ?? null,
          loadAvg1: h.loadAvg1 ?? whm?.loadAvg.one ?? null,
          cpuCores: h.cpuCores ?? null,
        } as never,
        agentLastSeen: now,
        agentInstalled: true,
        securityReport: latestSec?.securityJson ? JSON.parse(latestSec.securityJson) : null,
        packageUpdates: latestPkg?.packageUpdatesJson ? JSON.parse(latestPkg.packageUpdatesJson) : null,
        now,
      };
      const violations = evaluateAllRules(ruleCtx);
      const recon = await reconcileAlerts(server.id, violations);
      if (recon.opened > 0 || recon.resolved > 0) {
        eventBus.emitEvent({
          type: 'alerts:changed',
          serverId: server.id,
          at: now.toISOString(),
        });
      }
    } catch (alertErr) {
      // Reconciliation não pode quebrar o heartbeat — log e segue.
      // eslint-disable-next-line no-console
      console.error('[alerts] reconcile falhou:', alertErr);
    }

    await invalidate('servers:list', `server:${server.id}`);
    eventBus.emitEvent({
      type: 'snapshot:created',
      serverId: server.id,
      source: 'agent',
      at: new Date().toISOString(),
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Long-poll: agent calls every ~5s and waits up to LP_WAIT_MS for a task to
// land. Keeps task latency low without spamming the network. The server-side
// "claim" sets status=claimed atomically so two parallel pulls never get the
// same task.
const LP_WAIT_MS = 25_000;
const LP_INTERVAL_MS = 1_000;

async function claimNextTask(serverId: number): Promise<AgentTaskClaim | null> {
  // Prisma SQLite doesn't have UPDATE...RETURNING with conditional WHERE in a
  // single query the way Postgres does. We do the find + conditional update in
  // a transaction; status check inside the update keeps it race-safe.
  return prisma.$transaction(async (tx) => {
    const candidate = await tx.agentTask.findFirst({
      where: { serverId, status: 'pending' },
      orderBy: { createdAt: 'asc' },
    });
    if (!candidate) return null;
    const claimed = await tx.agentTask.updateMany({
      where: { id: candidate.id, status: 'pending' },
      data: { status: 'claimed', claimedAt: new Date() },
    });
    if (claimed.count === 0) return null;
    return {
      id: candidate.id,
      tool: candidate.tool as AgentToolName,
      params: candidate.paramsJson ? JSON.parse(candidate.paramsJson) : {},
    };
  });
}

router.get('/tasks', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await authenticateAgent(req);
    const start = Date.now();
    while (Date.now() - start < LP_WAIT_MS) {
      const task = await claimNextTask(server.id);
      if (task) {
        res.json({ task });
        return;
      }
      await new Promise((r) => setTimeout(r, LP_INTERVAL_MS));
    }
    res.json({ task: null });
  } catch (err) {
    next(err);
  }
});

const completionSchema = z.object({
  ok: z.boolean(),
  output: z.unknown(),
  error: z.string().nullable().optional(),
  durationMs: z.number().int().nonnegative(),
});

router.post('/tasks/:id/complete', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await authenticateAgent(req);
    const id = Number.parseInt(req.params.id ?? '', 10);
    if (!Number.isFinite(id)) throw new ValidationError('id inválido');
    const parsed = completionSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError('payload inválido', parsed.error.flatten());
    const c = parsed.data as AgentTaskCompletion;

    const task = await prisma.agentTask.findFirst({ where: { id, serverId: server.id } });
    if (!task) throw new NotFoundError('task não encontrada');

    await prisma.agentTask.update({
      where: { id },
      data: {
        status: c.ok ? 'done' : 'failed',
        completedAt: new Date(),
        ok: c.ok,
        outputJson: JSON.stringify(c.output ?? null),
        error: c.error ?? null,
        durationMs: c.durationMs,
      },
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

const appendSchema = z.object({
  // Chunk pode chegar grande (uma sessão de apt upgrade pode jogar muito
  // texto). Limite generoso por chunk; cap total acumulado é tratado abaixo.
  append: z.string().max(64 * 1024),
});

/**
 * Append-only log streaming. Agent chama enquanto executa uma tool de
 * longa duração (ex.: package_apply_updates) pra empurrar stdout/stderr
 * em chunks. Frontend faz polling de getTask e vê o log crescer.
 *
 * Limite total por task: 512KB. Após isso, novos chunks são silenciosamente
 * descartados (mas o backend continua aceitando o request — não queremos
 * matar a task remota).
 */
const OUTPUT_LOG_MAX = 512 * 1024;

router.post('/tasks/:id/append', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await authenticateAgent(req);
    const id = Number.parseInt(req.params.id ?? '', 10);
    if (!Number.isFinite(id)) throw new ValidationError('id inválido');
    const parsed = appendSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError('payload inválido', parsed.error.flatten());

    const task = await prisma.agentTask.findFirst({
      where: { id, serverId: server.id },
      select: { id: true, outputLog: true, status: true },
    });
    if (!task) throw new NotFoundError('task não encontrada');
    // Aceita append só durante claimed (em execução) — depois de done/failed
    // não faz sentido. Evita corrida onde resultado final + append concorrem.
    if (task.status !== 'claimed' && task.status !== 'pending') {
      res.json({ ok: true, ignored: true });
      return;
    }

    const current = task.outputLog ?? '';
    if (current.length >= OUTPUT_LOG_MAX) {
      res.json({ ok: true, capped: true });
      return;
    }
    const room = OUTPUT_LOG_MAX - current.length;
    const next = current + parsed.data.append.slice(0, room);

    await prisma.agentTask.update({
      where: { id },
      data: { outputLog: next },
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
