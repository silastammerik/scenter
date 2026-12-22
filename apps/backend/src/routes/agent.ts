import { deriveOsFamily, splitWindowsInfo, windowsInfoSchema } from '@/lib/windowsAgent';
import { randomBytes } from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import type {
  AgentTaskClaim,
  AgentTaskCompletion,
  AgentToolName,
} from '@repo/types';
import { prisma } from '@/lib/prisma';
import { matchServer } from '@/lib/securityMatcher';
import { runImmediateAutoApplyForServer } from '@/jobs/cveAutoApplyEngine';
import { invalidate } from '@/lib/cache';
import { eventBus } from '@/lib/eventBus';
import { parseWhmRaw, type WhmRawBag } from '@/lib/whmParsers';
import { parsePleskRaw, type PleskRawBag } from '@/lib/pleskParsers';
import { evaluateAllRules, loadAlertRuleConfigs, type RuleContext } from '@/lib/alertRules';
import { reconcileAlerts } from '@/lib/alerts';
import { createActivity } from '@/lib/activities';
import { ref } from '@/lib/storedText';
import { findLatestInMajor, getLatestCpanelVersions } from '@/lib/cpanelVersion';
import { NotFoundError, ValidationError } from '@/lib/errors';
import { publicAppUrl } from '@/lib/publicUrl';
import { inventorySchema, storeInventory } from '@/lib/vuln/inventory';
import { scheduleOsvCheck } from '@/lib/vuln/osvRunner';

const router = Router();

export function generateAgentToken(): string {
  return `sct_agent_${randomBytes(24).toString('base64url')}`;
}

// ─── Device-code flow (tokenless install) ──────────────────────────────
//
// Permite `curl ... install.sh | bash` SEM ?token=… (vindo da landing).
// O agent cria um device-code, mostra URL/code pro user, e faz polling
// aguardando aprovação no browser. Quando o user confirma em
// /install/<code>, o backend emite agentToken e o agent finaliza install.
//
// Fluxo: POST device-code → polling GET device-code/:code → script lê
// agentToken aprovado → continua install normal.

router.post('/device-code', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { generateDeviceCode, DEVICE_CODE_TTL_MS } = await import('@/lib/deviceCode');
    // Schema tolerante: tudo opcional, sem rejeitar payload inválido —
    // o script do agent deve conseguir criar code mesmo se algumas info
    // não puderem ser detectadas no host (ex.: lsb_release ausente).
    const body = (req.body ?? {}) as {
      hostname?: unknown;
      osRelease?: unknown;
    };
    const hostname =
      typeof body.hostname === 'string' && body.hostname.length <= 255
        ? body.hostname.trim() || null
        : null;
    const osRelease =
      typeof body.osRelease === 'string' && body.osRelease.length <= 255
        ? body.osRelease.trim() || null
        : null;
    const ip =
      (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() ||
      req.socket.remoteAddress ||
      null;
    // Tenta criar — retry 3× em colisão de code (improvável, mas seguro).
    let row = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const code = generateDeviceCode();
        row = await prisma.agentDeviceCode.create({
          data: {
            code,
            status: 'pending',
            hostnameReported: hostname,
            osReported: osRelease,
            ipReported: ip,
            expiresAt: new Date(Date.now() + DEVICE_CODE_TTL_MS),
          },
        });
        break;
      } catch {
        // unique constraint — tenta de novo
      }
    }
    if (!row) {
      throw new Error('falha ao gerar device-code após 3 tentativas');
    }
    // URL base do frontend: env var (mesmo padrão dos emails) ou, sem ela,
    // a origem por onde o agent chegou (domínio único).
    const frontBase = publicAppUrl() || `${req.protocol}://${req.get('host') ?? ''}`;
    res.status(201).json({
      code: row.code,
      verificationUrl: `${frontBase}/install/${row.code}`,
      expiresAt: row.expiresAt.toISOString(),
      pollIntervalSec: 5,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Echo do IP de origem (texto puro). O agente chama com `curl -4` e `curl -6`
 * separadamente pra descobrir seu IP PÚBLICO v4 e v6 — o Cloudflare repassa o
 * IP real do cliente em `cf-connecting-ip`. Público (não vaza nada: devolve só
 * o IP de quem chamou) e sem dependência de terceiros (ipify etc.).
 */
router.get('/echo-ip', (req: Request, res: Response) => {
  const cfIp = req.headers['cf-connecting-ip'];
  const xff = req.headers['x-forwarded-for'];
  const ip =
    (typeof cfIp === 'string' ? cfIp.trim() : '') ||
    (typeof xff === 'string' ? (xff.split(',')[0] ?? '').trim() : '') ||
    req.socket.remoteAddress ||
    '';
  res.type('text/plain').send(ip);
});

router.get('/device-code/:code', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { isValidDeviceCode } = await import('@/lib/deviceCode');
    const code = String(req.params.code ?? '').toUpperCase();
    if (!isValidDeviceCode(code)) {
      // Sem ValidationError pra não vazar formato — apenas not found.
      res.status(404).json({ status: 'not_found' });
      return;
    }
    const row = await prisma.agentDeviceCode.findUnique({ where: { code } });
    if (!row) {
      res.status(404).json({ status: 'not_found' });
      return;
    }
    // Expiração lazy — se passou, marca expired E não devolve token.
    if (row.status === 'pending' && row.expiresAt.getTime() < Date.now()) {
      await prisma.agentDeviceCode.update({
        where: { id: row.id },
        data: { status: 'expired' },
      });
      res.json({ status: 'expired' });
      return;
    }
    if (row.status === 'approved') {
      // Single-use: depois de devolver o token, marca como "consumed"
      // (continua approved mas zera o token pra que poll subsequente
      // retorne sem credencial). Defensivo contra interceptação de poll.
      if (row.agentToken) {
        const token = row.agentToken;
        await prisma.agentDeviceCode.update({
          where: { id: row.id },
          data: { agentToken: null },
        });
        res.json({ status: 'approved', agentToken: token });
        return;
      }
      // Já consumido — segue retornando approved mas sem token novo.
      res.json({ status: 'approved' });
      return;
    }
    res.json({ status: row.status });
  } catch (err) {
    next(err);
  }
});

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
  // Agente Windows manda 'windows'. Agentes Linux não mandam nada (ausente
  // = Linux), então nada muda pra eles.
  osFamily: z.enum(['linux', 'windows']).optional(),
  windows: windowsInfoSchema.nullable().optional(),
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
  // Sessões ativas (who) — usuário, tty, origem, horário de login.
  activeSessions: z
    .array(
      z.object({
        user: z.string().max(64),
        tty: z.string().max(64),
        from: z.string().max(255),
        loginAt: z.string().max(40),
      }),
    )
    .max(200)
    .optional()
    .default([]),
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
  whmRaw: z.record(z.string(), z.unknown()).nullable().optional(),
  // Saída de `plesk db` que o agent coleta localmente. Mesmo formato do
  // whmRaw — backend reparseia. Null quando o host não é Plesk.
  pleskRaw: z.record(z.string(), z.unknown()).nullable().optional(),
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
        // Windows: nome amigável do serviço ("World Wide Web Publishing").
        displayName: z.string().max(200).nullable().optional(),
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
      manager: z.enum(['apt', 'dnf', 'yum', 'zypper', 'windows-update', 'unknown']),
      distro: z.string().max(80).nullable(),
      updates: z
        .array(
          z.object({
            name: z.string().max(200),
            current: z.string().max(120).nullable(),
            available: z.string().max(120),
            repo: z.string().max(120).nullable(),
            security: z.boolean(),
            // Só Windows Update: título completo, severidade MSRC e tamanho.
            title: z.string().max(300).nullable().optional(),
            severity: z.string().max(40).nullable().optional(),
            sizeBytes: z.number().nonnegative().nullable().optional(),
          }),
        )
        .max(5000),
      error: z.string().max(500).nullable(),
    })
    .nullable()
    .optional(),
  // Logins de root detectados desde o último heartbeat. O agent mantém um
  // marcador local (timestamp) e envia só as entradas novas. Backend
  // converte em Activity rows. Limite generoso (eventos raros).
  // Servidor pediu reboot? Ubuntu: /var/run/reboot-required. RHEL: needs-restarting -r.
  rebootRequired: z.boolean().optional(),
  rebootRequiredPkgs: z.array(z.string().max(200)).max(500).optional(),
  primaryIp: z.string().max(64).nullable().optional(),
  publicIp4: z.string().max(64).nullable().optional(),
  publicIp6: z.string().max(64).nullable().optional(),
  /**
   * Coleta de backup do cPanel — null quando não tem cPanel ou
   * `/var/cpanel/backups` não existe. Backend faz upsert dos `history[]`
   * em `BackupRun` (key única por serverId+source+runDate).
   */
  cpanelBackups: z
    .object({
      config: z
        .object({
          enabled: z.string().nullable().optional(),
          backupDir: z.string().max(255).nullable().optional(),
          type: z.string().max(40).nullable().optional(),
          daily: z.string().nullable().optional(),
          weekly: z.string().nullable().optional(),
          monthly: z.string().nullable().optional(),
          retentionDays: z.number().int().nullable().optional(),
          retentionWeeks: z.number().int().nullable().optional(),
          retentionMonths: z.number().int().nullable().optional(),
        })
        .partial()
        .nullable()
        .optional(),
      history: z
        .array(
          z.object({
            date: z.string().max(40),
            sizeBytes: z.number().nonnegative().nullable(),
            itemsCount: z.number().int().nonnegative().nullable(),
          }),
        )
        .max(30),
      lastSkipped: z.array(z.string().max(200)).max(500).default([]),
      lastLogTail: z.string().max(8000).nullable().optional(),
      backupDir: z.string().max(200).optional(),
      ageHours: z.number().int().nonnegative().nullable().optional(),
    })
    .nullable()
    .optional(),
  /** JetBackup — agent só transporta bags crus de `listJobs/Queues/Destinations`.
   *  Backend reparseia em `lib/backups.ts`. Null quando JetBackup não detectado. */
  jetBackup: z
    .object({
      variant: z.enum(['jb5', 'jb4']).optional(),
      version: z.string().max(40).nullable().optional(),
      jobsRaw: z.unknown().nullable().optional(),
      destinationsRaw: z.unknown().nullable().optional(),
      statisticsRaw: z.unknown().nullable().optional(),
      /** Array de bags `listBackups` — 1 por job iterado. */
      backupsRaw: z.array(z.unknown()).max(20).optional(),
    })
    .nullable()
    .optional(),
  recentRootLogins: z
    .array(
      z.object({
        at: z.string().max(40),
        via: z.string().max(40),
        from: z.string().max(255),
        status: z.string().max(40),
        // Windows: quem logou (DOMINIO\\usuario). No Linux é sempre root.
        user: z.string().max(120).optional(),
      }),
    )
    .max(100)
    .optional()
    .default([]),
});

router.post('/heartbeat', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await authenticateAgent(req);
    const parsed = heartbeatSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError('payload inválido', parsed.error.flatten());
    const h = parsed.data;
    const osFamily = deriveOsFamily(h);
    const win = splitWindowsInfo(osFamily === 'windows' ? h.windows : null, new Date());

    // Captura estado anterior pra detectar transições (agent_online,
    // snapshot_first). `agentLastSeen` é null no 1º heartbeat de todos os
    // tempos; presente nos demais. Snapshot count = 0 → 1ª coleta.
    const prevAgentLastSeen = server.agentLastSeen;
    const prevSnapshotCount = await prisma.snapshot.count({
      where: { serverId: server.id },
    });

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
        workspaceId: server.workspaceId,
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
        sessionsJson: JSON.stringify(h.activeSessions ?? []),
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
        windowsJson: win.info ? JSON.stringify(win.info) : null,
        windowsInventoryJson: win.inventory ? JSON.stringify(win.inventory) : null,
        rebootRequired: h.rebootRequired ?? false,
        rebootRequiredPkgsJson:
          h.rebootRequiredPkgs && h.rebootRequiredPkgs.length > 0
            ? JSON.stringify(h.rebootRequiredPkgs)
            : null,
        primaryIp: h.primaryIp ?? null,
        publicIp4: h.publicIp4?.trim() || null,
        publicIp6: h.publicIp6?.trim() || null,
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
        osFamily,
      },
    });

    // ── Backups: persiste runs + destinations do cPanel ───────────────────
    //
    // Independente do threshold engine — falhas aqui não devem quebrar o
    // heartbeat. Roda fire-and-forget com catch.
    try {
      if (h.cpanelBackups) {
        const { persistCpanelBackups } = await import('@/lib/backups');
        await persistCpanelBackups(server.id, server.workspaceId, h.cpanelBackups);
      }
      if (whm?.backups && whm.backups.length > 0) {
        const { persistCpanelDestinations } = await import('@/lib/backups');
        await persistCpanelDestinations(server.id, server.workspaceId, {
          destinations: whm.backups.map((d) => ({
            id: d.id || d.name,
            name: d.name,
            type: d.type,
            enabled: !d.disabled,
            config: null,
          })),
        });
      }
      if (h.jetBackup) {
        const { persistJetBackup } = await import('@/lib/backups');
        await persistJetBackup(server.id, server.workspaceId, h.jetBackup);
      }
    } catch (backupErr) {
      console.warn(
        `[backups] persist falhou pra server ${server.id}:`,
        backupErr instanceof Error ? backupErr.message : backupErr,
      );
    }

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
      const cpanelLatestMap = await getLatestCpanelVersions();
      const currentCpanelVersion = whm?.cpanelVersion ?? null;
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
          rebootRequired: h.rebootRequired ?? false,
          rebootRequiredPkgs: h.rebootRequiredPkgs ?? [],
          cpanelVersion: currentCpanelVersion,
          latestCpanelVersion: findLatestInMajor(currentCpanelVersion, cpanelLatestMap),
        } as never,
        agentLastSeen: now,
        agentInstalled: true,
        securityReport: latestSec?.securityJson ? JSON.parse(latestSec.securityJson) : null,
        packageUpdates: latestPkg?.packageUpdatesJson ? JSON.parse(latestPkg.packageUpdatesJson) : null,
        now,
        ruleConfigs: await loadAlertRuleConfigs(server.workspaceId, server.id),
        osFamily,
      };
      const violations = evaluateAllRules(ruleCtx);
      const recon = await reconcileAlerts(server.id, server.workspaceId, violations);
      if (recon.opened > 0 || recon.resolved > 0) {
        eventBus.emitEvent({
          type: 'alerts:changed',
          serverId: server.id,
          at: now.toISOString(),
        });
      }
      // Cada alerta novo/resolvido vira um item no feed de atividades.
      for (const a of recon.openedAlerts) {
        const sev =
          a.severity === 'critical'
            ? 'crit'
            : a.severity === 'warning'
              ? 'warn'
              : 'info';
        // `cpanel_outdated` ganha um kind dedicado no feed pra usuário
        // entender de relance "tem update do cPanel" — em vez de aparecer
        // como mais um alert_opened genérico.
        if (a.ruleId === 'cpanel_outdated') {
          const latest = findLatestInMajor(currentCpanelVersion, cpanelLatestMap);
          await createActivity({
            workspaceId: server.workspaceId,
            serverId: server.id,
            kind: 'cpanel_update_available',
            severity: 'info',
            title: a.title,
            detail: a.message,
            data: {
              ruleId: a.ruleId,
              currentVersion: currentCpanelVersion,
              latestVersion: latest,
            },
            occurredAt: now,
          });
          continue;
        }
        await createActivity({
          workspaceId: server.workspaceId,
          serverId: server.id,
          kind: 'alert_opened',
          severity: sev,
          title: a.title,
          detail: a.message,
          data: { ruleId: a.ruleId, severity: a.severity },
          occurredAt: now,
        });
      }
      for (const a of recon.resolvedAlerts) {
        await createActivity({
          workspaceId: server.workspaceId,
          serverId: server.id,
          kind: 'alert_resolved',
          severity: 'ok',
          title: ref('activity.alert_resolved', { title: a.title }),
          data: { ruleId: a.ruleId },
          occurredAt: now,
        });
      }
    } catch (alertErr) {
      // Reconciliation não pode quebrar o heartbeat — log e segue.
      // eslint-disable-next-line no-console
      console.error('[alerts] reconcile falhou:', alertErr);
    }

    // ── Atividades de ciclo de vida ───────────────────────────────────────
    try {
      // 1ª coleta de todos os tempos pra esse servidor
      if (prevSnapshotCount === 0) {
        await createActivity({
          workspaceId: server.workspaceId,
          serverId: server.id,
          kind: 'snapshot_first',
          severity: 'ok',
          title: ref('activity.snapshot_first.title'),
          detail: h.osRelease ? ref('activity.snapshot_first.detail', { os: h.osRelease }) : null,
          occurredAt: now,
        });
      } else if (prevAgentLastSeen) {
        // Agent voltou depois de um gap longo — "agent_online" só se ficou
        // > 5min sem reportar (evita ruído nos reboots curtos do timer).
        const gapMs = now.getTime() - prevAgentLastSeen.getTime();
        if (gapMs > 5 * 60_000) {
          const gapMin = Math.round(gapMs / 60_000);
          await createActivity({
            workspaceId: server.workspaceId,
          serverId: server.id,
            kind: 'agent_online',
            severity: 'ok',
            title: ref('activity.agent_online.title'),
            detail: ref('activity.agent_online.detail', { n: gapMin }),
            occurredAt: now,
          });
        }
      }
      // Logins de root reportados pelo agent — cada entry vira uma activity.
      for (const login of h.recentRootLogins ?? []) {
        const occurredAt = (() => {
          const t = Date.parse(login.at);
          return Number.isFinite(t) ? new Date(t) : now;
        })();
        // Windows não tem root: o agente manda os logons de administradores
        // (evento 4624, console ou RDP) com o nome de quem entrou.
        const title =
          osFamily === 'windows'
            ? ref(login.from ? 'activity.admin_login.title_from' : 'activity.admin_login.title', {
                user: login.user ? ` (${login.user})` : '',
                via: login.via,
                from: login.from ?? '',
              })
            : ref(login.from ? 'activity.root_login.title_from' : 'activity.root_login.title', {
                via: login.via,
                from: login.from ?? '',
              });
        await createActivity({
          workspaceId: server.workspaceId,
          serverId: server.id,
          kind: 'root_login',
          severity: 'warn',
          title,
          detail: login.status,
          data: { ...login, osFamily },
          occurredAt,
        });
      }
    } catch (actErr) {
      // eslint-disable-next-line no-console
      console.error('[activities] criação falhou:', actErr);
    }

    // Cache keys agora são por-workspace.
    await invalidate(`servers:list:w${server.workspaceId}`, `server:w${server.workspaceId}:${server.id}`);
    eventBus.emitEvent({
      type: 'snapshot:created',
      serverId: server.id,
      source: 'agent',
      at: new Date().toISOString(),
    });

    // Security matcher — só dispara quando o heartbeat trouxe
    // packageUpdates novos (agent envia a cada ~1h). Async pra não
    // bloquear o response do agent. Após reconciliar os findings, dispara o
    // auto-apply IMEDIATO (no-op se a política não está em modo 'immediate') —
    // é o que torna o "aplicar na hora" instantâneo pós-scan.
    //
    // Windows: o matcher compara o build do sistema com o catálogo MSRC e
    // roda quando chega scan de updates ou inventário. O auto-apply de
    // CVE não vale para Windows (o "pacote" do achado é o próprio sistema).
    if (osFamily === 'windows') {
      if (h.packageUpdates || win.inventory) {
        void matchServer(server.id).catch((err) => {
          console.warn(
            `[matcher] server ${server.id} pós-heartbeat falhou:`,
            err instanceof Error ? err.message : err,
          );
        });
      }
    } else if (h.packageUpdates) {
      void matchServer(server.id)
        .then(() => runImmediateAutoApplyForServer(server.id))
        .catch((err) => {
          console.warn(
            `[matcher] server ${server.id} pós-heartbeat falhou:`,
            err instanceof Error ? err.message : err,
          );
        });
    }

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

/**
 * Parse defensivo do `paramsJson`. Se o conteúdo tiver caracteres de
 * controle não-escapados (ex.: INSERT manual no Postgres com `encode()`
 * que quebra base64 a cada 76 chars), o JSON.parse explode e DERRUBA o
 * endpoint inteiro — bloqueando TODOS os agents do workspace. Defesa em
 * profundidade: tenta limpar controle-chars primeiro; se ainda assim
 * quebrar, devolve {} com log.
 */
function parseParamsSafe(s: string | null): Record<string, unknown> {
  if (!s) return {};
  try {
    return JSON.parse(s);
  } catch {
    // 2ª tentativa: escapa control chars problemáticos (\n \r \t etc.).
    try {
      const cleaned = s
        // eslint-disable-next-line no-control-regex
        .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
        .replace(/\n/g, '\\n')
        .replace(/\r/g, '\\r')
        .replace(/\t/g, '\\t');
      return JSON.parse(cleaned);
    } catch (err) {
      console.warn(
        '[agent.tasks] paramsJson corrompido — usando {} como fallback:',
        err instanceof Error ? err.message : err,
      );
      return {};
    }
  }
}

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
      params: parseParamsSafe(candidate.paramsJson),
    };
  });
}

// ─── Inventário completo de pacotes ────────────────────────────────────
//
// O heartbeat só leva os updates PENDENTES. Pra cruzar com as bases de
// vulnerabilidade (OSV) é preciso a lista inteira do que está instalado.
// Ela vem por aqui, separada do heartbeat, porque:
//   • é grande (milhares de linhas) e muda pouco — o agent só manda
//     quando o hash muda;
//   • agents antigos simplesmente não chamam esta rota e seguem
//     funcionando com o matcher de advisories.
// Corpo: ver `inventorySchema`. Aceita `Content-Encoding: gzip`.
router.post('/inventory', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await authenticateAgent(req);
    const parsed = inventorySchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError('payload inválido', parsed.error.flatten());
    const stored = await storeInventory(server.id, parsed.data);
    // Lista mudou → checa no OSV agora, fora do ciclo da request.
    if (stored.changed) scheduleOsvCheck(server.id);
    res.json({ ok: true, hash: parsed.data.hash, packages: stored.packageCount });
  } catch (err) {
    next(err);
  }
});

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

/**
 * Detecta no-op num apply real de pacote (#2): o agent retorna ok=true mas o
 * gerenciador não tinha o que aplicar ("Nothing to do" etc.). Isso significa
 * que o pacote JÁ está atualizado e o finding correspondente está obsoleto —
 * não houve "aplicação" de fato. Reconhecer isso evita contar como sucesso e
 * permite sinalizar pra reconciliação (o agent já força refresh do scan após
 * cada apply, então o matcher fecha o finding no próximo heartbeat).
 */
function detectApplyNoop(output: unknown): { noop: boolean; pkg: string | null } {
  if (output == null || typeof output !== 'object') return { noop: false, pkg: null };
  const o = output as Record<string, unknown>;
  // Só vale pra apply REAL de 1 pacote (não simulação/dry-run).
  if (o.simulated === true) return { noop: false, pkg: null };
  const tail = typeof o.tail === 'string' ? o.tail : '';
  const head = typeof o.head === 'string' ? o.head : '';
  const log = `${head}\n${tail}`;
  const pkg = typeof o.package === 'string' ? o.package : null;
  // Padrões por gerenciador: dnf/yum/zypper "Nothing to do"; apt "0 upgraded"
  // ou "already the newest version".
  const noop =
    /Nothing to do\.?/i.test(log) ||
    /is already the newest version/i.test(log) ||
    /0 upgraded, 0 newly installed/i.test(log) ||
    /No update candidate|No packages to upgrade/i.test(log);
  return { noop, pkg };
}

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

    // No-op de apply real (#2): registra no feed que o pacote já estava
    // atualizado (finding obsoleto). O agent já força refresh do scan após o
    // apply, então o matcher fecha o finding no próximo heartbeat — aqui só
    // damos visibilidade (evita parecer que "aplicou" algo que não mudou nada).
    if (c.ok && task.tool === 'package_apply_one') {
      const { noop, pkg } = detectApplyNoop(c.output);
      if (noop) {
        await createActivity({
          workspaceId: task.workspaceId,
          serverId: task.serverId,
          kind: 'package_apply_noop',
          severity: 'info',
          title: pkg
            ? ref('activity.package_noop.title', { pkg })
            : ref('activity.package_noop.title_unknown'),
          detail: pkg
            ? ref('activity.package_noop.detail', { pkg })
            : ref('activity.package_noop.detail_unknown'),
          data: { package: pkg, noop: true },
        });
      }
    }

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
