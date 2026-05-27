/**
 * Migra todos os dados do SQLite (DATABASE_URL=file:./dev.db) pro
 * Postgres novo (DATABASE_URL_PG=postgresql://...).
 *
 * Modelo de tenancy: tudo vai pra UM workspace default ("Pró Condômino").
 * IDs são preservados (inserts explícitos + setval no fim de cada tabela
 * pra sequence apontar pro próximo). `publicId` é gerado novo (cuid).
 *
 * Ordem (respeita FKs):
 *   1. Workspace default (id=1)
 *   2. SystemSettings (singleton)
 *   3. AISettings    (singleton)
 *   4. User
 *   5. Server
 *   6. Snapshot
 *   7. AgentTask
 *   8. Alert
 *   9. Activity
 *
 * Idempotência: se uma tabela já tem dado no Postgres, aborta com erro
 * claro. Não tenta upsertar — pra reset é só TRUNCATE manual e re-rodar.
 *
 * Uso:
 *   pnpm exec tsx scripts/migrate-to-postgres.ts
 */
import { PrismaClient as SqliteClient } from '@prisma/client';
// eslint-disable-next-line import/no-relative-packages
import { PrismaClient as PgClient } from '../node_modules/.prisma/client-pg';

const WORKSPACE_NAME = 'Pró Condômino';
const WORKSPACE_SLUG = 'procondomino';

async function abortIfNotEmpty(pg: PgClient): Promise<void> {
  const counts = {
    workspaces: await pg.workspace.count(),
    users: await pg.user.count(),
    servers: await pg.server.count(),
    snapshots: await pg.snapshot.count(),
    activities: await pg.activity.count(),
  };
  const hasData = Object.values(counts).some((c) => c > 0);
  if (hasData) {
    console.error('[abort] Postgres já tem dados:', counts);
    console.error('Limpe antes de rodar de novo:');
    console.error(`  PGPASSWORD=... psql -h ... -U ... -d scenter \\`);
    console.error(`    -c 'TRUNCATE "Workspace","User","Server","Snapshot","AgentTask","Alert","Activity","AISettings","SystemSettings" RESTART IDENTITY CASCADE;'`);
    process.exit(1);
  }
}

async function setval(pg: PgClient, table: string, column = 'id'): Promise<void> {
  // Re-alinha a sequence pro MAX(id)+1. Sem isso o próximo INSERT
  // auto-incrementado do Postgres tenta id=1 e estoura unique.
  await pg.$executeRawUnsafe(
    `SELECT setval(pg_get_serial_sequence('"${table}"', '${column}'),
                   COALESCE((SELECT MAX("${column}") FROM "${table}"), 0) + 1,
                   false)`,
  );
}

async function main() {
  const lite = new SqliteClient();
  const pg = new PgClient();

  try {
    console.log('🔍 verificando destino…');
    await abortIfNotEmpty(pg);

    // ── 1. Workspace default ─────────────────────────────────────────
    console.log('📦 criando workspace default…');
    const ws = await pg.workspace.create({
      data: {
        id: 1,
        name: WORKSPACE_NAME,
        slug: WORKSPACE_SLUG,
        plan: 'pro',
      },
    });
    await setval(pg, 'Workspace');
    const workspaceId = ws.id;
    console.log(`   ✓ workspace #${ws.id} "${ws.name}" (publicId=${ws.publicId})`);

    // ── 2. SystemSettings ────────────────────────────────────────────
    console.log('📦 system settings…');
    const sys = await lite.systemSettings.findUnique({ where: { id: 1 } });
    if (sys) {
      await pg.systemSettings.create({
        data: {
          id: 1,
          activityRetentionDays: sys.activityRetentionDays,
          activityRetentionMaxRows: sys.activityRetentionMaxRows,
          updatedAt: sys.updatedAt,
          updatedBy: sys.updatedBy,
        },
      });
      console.log('   ✓ 1 row');
    } else {
      console.log('   · sqlite não tinha, usando defaults do schema');
    }

    // ── 3. AISettings ────────────────────────────────────────────────
    console.log('📦 ai settings…');
    const ai = await lite.aISettings.findUnique({ where: { id: 1 } });
    if (ai) {
      await pg.aISettings.create({
        data: {
          id: 1,
          provider: ai.provider,
          apiKey: ai.apiKey,
          baseUrl: ai.baseUrl,
          model: ai.model,
          active: ai.active,
          updatedAt: ai.updatedAt,
          updatedBy: ai.updatedBy,
        },
      });
      console.log('   ✓ 1 row');
    } else {
      console.log('   · sqlite não tinha, será criado vazio na 1ª chamada');
    }

    // ── 4. Users ─────────────────────────────────────────────────────
    console.log('📦 users…');
    const users = await lite.user.findMany({ orderBy: { id: 'asc' } });
    for (const u of users) {
      await pg.user.create({
        data: {
          id: u.id,
          workspaceId,
          email: u.email,
          passwordHash: u.passwordHash,
          name: u.name,
          role: u.role,
          preferencesJson: u.preferencesJson,
          createdAt: u.createdAt,
          updatedAt: u.updatedAt,
        },
      });
    }
    await setval(pg, 'User');
    console.log(`   ✓ ${users.length} rows`);

    // ── 5. Servers ───────────────────────────────────────────────────
    console.log('📦 servers…');
    const servers = await lite.server.findMany({ orderBy: { id: 'asc' } });
    for (const s of servers) {
      await pg.server.create({
        data: {
          id: s.id,
          workspaceId,
          label: s.label,
          hostname: s.hostname,
          port: s.port,
          username: s.username,
          apiToken: s.apiToken,
          insecureTLS: s.insecureTLS,
          group: s.group,
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
          lastCheckedAt: s.lastCheckedAt,
          lastError: s.lastError,
          agentToken: s.agentToken,
          agentLastSeen: s.agentLastSeen,
          agentVersion: s.agentVersion,
        },
      });
    }
    await setval(pg, 'Server');
    console.log(`   ✓ ${servers.length} rows`);

    // ── 6. Snapshots (a tabela grande) ───────────────────────────────
    console.log('📦 snapshots… (esse pode demorar)');
    const totalSnaps = await lite.snapshot.count();
    const PAGE = 500;
    let migrated = 0;
    for (let offset = 0; offset < totalSnaps; offset += PAGE) {
      const batch = await lite.snapshot.findMany({
        orderBy: { id: 'asc' },
        skip: offset,
        take: PAGE,
      });
      // createMany é mais rápido pra batch — só não retorna IDs, mas
      // estamos passando ID explícito. Skip duplicates pra ser idempotente.
      await pg.snapshot.createMany({
        data: batch.map((s) => ({
          id: s.id,
          workspaceId,
          serverId: s.serverId,
          collectedAt: s.collectedAt,
          hostname: s.hostname,
          osRelease: s.osRelease,
          kernel: s.kernel,
          loadAvg1: s.loadAvg1,
          loadAvg5: s.loadAvg5,
          loadAvg15: s.loadAvg15,
          cpanelVersion: s.cpanelVersion,
          accountsTotal: s.accountsTotal,
          diskUsedMB: s.diskUsedMB,
          bandwidthMB: s.bandwidthMB,
          accountsJson: s.accountsJson,
          servicesJson: s.servicesJson,
          ipsJson: s.ipsJson,
          phpVersionsJson: s.phpVersionsJson,
          cpanelFeaturesCount: s.cpanelFeaturesCount,
          errorsJson: s.errorsJson,
          ramTotalKB: s.ramTotalKB,
          ramUsedKB: s.ramUsedKB,
          ramCachedKB: s.ramCachedKB,
          swapTotalKB: s.swapTotalKB,
          swapUsedKB: s.swapUsedKB,
          cpuModel: s.cpuModel,
          cpuCores: s.cpuCores,
          cpuMHz: s.cpuMHz,
          cpuPct: s.cpuPct,
          uptimeSec: s.uptimeSec,
          fdUsed: s.fdUsed,
          fdMax: s.fdMax,
          pingLatencyMs: s.pingLatencyMs,
          connCount: s.connCount,
          sshSessions: s.sshSessions,
          filesystemsJson: s.filesystemsJson,
          interfacesJson: s.interfacesJson,
          processesJson: s.processesJson,
          diskstatsJson: s.diskstatsJson,
          mdadmJson: s.mdadmJson,
          panelsJson: s.panelsJson,
          securityJson: s.securityJson,
          packageUpdatesJson: s.packageUpdatesJson,
          backupsJson: s.backupsJson,
          certsJson: s.certsJson,
          autosslProblemsJson: s.autosslProblemsJson,
          resellersJson: s.resellersJson,
          mailQueueSize: s.mailQueueSize,
          dnsZonesJson: s.dnsZonesJson,
          source: s.source,
          rawJson: s.rawJson,
        })),
      });
      migrated += batch.length;
      process.stdout.write(`\r   · ${migrated}/${totalSnaps}`);
    }
    process.stdout.write('\r');
    await setval(pg, 'Snapshot');
    console.log(`   ✓ ${totalSnaps} rows`);

    // ── 7. AgentTask ─────────────────────────────────────────────────
    console.log('📦 agent tasks…');
    const tasks = await lite.agentTask.findMany({ orderBy: { id: 'asc' } });
    if (tasks.length > 0) {
      await pg.agentTask.createMany({
        data: tasks.map((t) => ({
          id: t.id,
          workspaceId,
          serverId: t.serverId,
          tool: t.tool,
          paramsJson: t.paramsJson,
          status: t.status,
          createdAt: t.createdAt,
          claimedAt: t.claimedAt,
          completedAt: t.completedAt,
          ok: t.ok,
          outputJson: t.outputJson,
          outputLog: t.outputLog,
          error: t.error,
          durationMs: t.durationMs,
        })),
      });
      await setval(pg, 'AgentTask');
    }
    console.log(`   ✓ ${tasks.length} rows`);

    // ── 8. Alerts ────────────────────────────────────────────────────
    console.log('📦 alerts…');
    const alerts = await lite.alert.findMany({ orderBy: { id: 'asc' } });
    if (alerts.length > 0) {
      // createMany não gera publicId default — temos que passar manualmente.
      // Usa o cuid via Prisma client batch.
      for (const a of alerts) {
        await pg.alert.create({
          data: {
            id: a.id,
            workspaceId,
            serverId: a.serverId,
            ruleId: a.ruleId,
            severity: a.severity,
            title: a.title,
            message: a.message,
            found: a.found,
            triggeredAt: a.triggeredAt,
            resolvedAt: a.resolvedAt,
          },
        });
      }
      await setval(pg, 'Alert');
    }
    console.log(`   ✓ ${alerts.length} rows`);

    // ── 9. Activities (também a grande) ──────────────────────────────
    console.log('📦 activities…');
    const totalAct = await lite.activity.count();
    let actMigrated = 0;
    for (let offset = 0; offset < totalAct; offset += PAGE) {
      const batch = await lite.activity.findMany({
        orderBy: { id: 'asc' },
        skip: offset,
        take: PAGE,
      });
      // createMany dispara default cuid pra publicId.
      for (const a of batch) {
        await pg.activity.create({
          data: {
            id: a.id,
            workspaceId,
            serverId: a.serverId,
            kind: a.kind,
            severity: a.severity,
            title: a.title,
            detail: a.detail,
            dataJson: a.dataJson,
            occurredAt: a.occurredAt,
          },
        });
      }
      actMigrated += batch.length;
      process.stdout.write(`\r   · ${actMigrated}/${totalAct}`);
    }
    process.stdout.write('\r');
    await setval(pg, 'Activity');
    console.log(`   ✓ ${totalAct} rows`);

    // ── Verificação final ─────────────────────────────────────────────
    console.log('\n🔍 conferindo destino:');
    const finalCounts = {
      workspaces: await pg.workspace.count(),
      users: await pg.user.count(),
      servers: await pg.server.count(),
      snapshots: await pg.snapshot.count(),
      tasks: await pg.agentTask.count(),
      alerts: await pg.alert.count(),
      activities: await pg.activity.count(),
    };
    console.table(finalCounts);
    console.log('\n✅ migração completa');
  } catch (err) {
    console.error('\n❌ falhou:', err);
    process.exit(1);
  } finally {
    await lite.$disconnect();
    await pg.$disconnect();
  }
}

void main();
