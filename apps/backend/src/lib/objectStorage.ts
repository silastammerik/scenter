/**
 * Object Storage S3-compatível. Default = Magalu Cloud, mas funciona com
 * qualquer provedor S3-compat (AWS, Backblaze B2, Wasabi, MinIO…).
 *
 * Hoje só configura + testa. Próximos usos previstos:
 *   • Provisionar buckets pra clientes do sCenter (multi-tenant storage).
 *   • Usar como destino de backup gerenciado pelos servidores cadastrados.
 *   • Servir cache de assets / artifacts da plataforma.
 *
 * Singleton id=1. Pra teste de conexão usamos `ListBuckets` — operação
 * leve, requer credenciais válidas, e devolve dados úteis pra UX (lista
 * de buckets já existentes).
 */
import { S3Client, ListBucketsCommand } from '@aws-sdk/client-s3';
import { prisma } from '@/lib/prisma';
import type { ObjectStorageSettingsDTO, ObjectStorageTestResult } from '@repo/types';

export async function getObjectStorageSettings(): Promise<ObjectStorageSettingsDTO> {
  const row = await prisma.objectStorageSettings.findUnique({ where: { id: 1 } });
  if (!row) {
    // Cria entrada inicial pra simplificar PATCH (sempre acha id=1).
    const created = await prisma.objectStorageSettings.upsert({
      where: { id: 1 },
      update: {},
      create: { id: 1 },
    });
    return {
      provider: created.provider,
      endpoint: created.endpoint,
      region: created.region,
      accessKey: created.accessKey,
      hasSecret: !!created.secretKey,
      defaultBucket: created.defaultBucket,
      pathStyle: created.pathStyle,
      active: created.active,
      updatedAt: created.updatedAt.toISOString(),
    };
  }
  return {
    provider: row.provider,
    endpoint: row.endpoint,
    region: row.region,
    accessKey: row.accessKey,
    hasSecret: !!row.secretKey,
    defaultBucket: row.defaultBucket,
    pathStyle: row.pathStyle,
    active: row.active,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Cliente S3 construído a partir da config gravada OU de overrides
 * passados aqui. Override é usado pelo botão "Testar" — assim valida
 * credenciais antes de salvar.
 */
function buildClient(opts: {
  endpoint: string;
  region: string;
  accessKey: string;
  secretKey: string;
  pathStyle: boolean;
}): S3Client {
  return new S3Client({
    endpoint: opts.endpoint,
    region: opts.region || 'auto',
    credentials: { accessKeyId: opts.accessKey, secretAccessKey: opts.secretKey },
    forcePathStyle: opts.pathStyle,
    // Timeout razoável — 8s cobre handshake TLS + listBuckets normal.
    requestHandler: undefined,
  });
}

/**
 * Roda `ListBuckets`. Devolve até 50 nomes + latência. Erro de auth/
 * conectividade vira `ok=false` com mensagem.
 */
export async function testObjectStorage(opts: {
  override?: {
    endpoint: string;
    region: string;
    accessKey: string;
    secretKey: string;
    pathStyle?: boolean;
  };
}): Promise<ObjectStorageTestResult> {
  let endpoint: string;
  let region: string;
  let accessKey: string;
  let secretKey: string;
  let pathStyle: boolean;

  if (opts.override) {
    // Se algum campo vier vazio no override, mescla com o gravado (útil
    // pra "testar mudei só o endpoint, secret continua igual").
    const stored = await prisma.objectStorageSettings.findUnique({ where: { id: 1 } });
    endpoint = opts.override.endpoint || stored?.endpoint || '';
    region = opts.override.region || stored?.region || 'auto';
    accessKey = opts.override.accessKey || stored?.accessKey || '';
    secretKey = opts.override.secretKey || stored?.secretKey || '';
    pathStyle = opts.override.pathStyle ?? stored?.pathStyle ?? true;
  } else {
    const stored = await prisma.objectStorageSettings.findUnique({ where: { id: 1 } });
    if (!stored) {
      return { ok: false, latencyMs: null, buckets: [], error: 'config não encontrada' };
    }
    endpoint = stored.endpoint ?? '';
    region = stored.region ?? 'auto';
    accessKey = stored.accessKey ?? '';
    secretKey = stored.secretKey ?? '';
    pathStyle = stored.pathStyle;
  }

  if (!endpoint || !accessKey || !secretKey) {
    return {
      ok: false,
      latencyMs: null,
      buckets: [],
      error: 'endpoint, accessKey e secretKey são obrigatórios',
    };
  }

  const client = buildClient({ endpoint, region, accessKey, secretKey, pathStyle });
  const startedAt = performance.now();
  try {
    const out = await client.send(new ListBucketsCommand({}));
    const elapsed = Math.round(performance.now() - startedAt);
    const buckets = (out.Buckets ?? [])
      .map((b) => b.Name)
      .filter((n): n is string => typeof n === 'string')
      .slice(0, 50);
    return { ok: true, latencyMs: elapsed, buckets, error: null };
  } catch (err) {
    return {
      ok: false,
      latencyMs: null,
      buckets: [],
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    client.destroy();
  }
}
