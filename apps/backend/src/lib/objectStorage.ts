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
import {
  S3Client,
  ListBucketsCommand,
  PutObjectCommand,
  GetObjectCommand,
  CreateBucketCommand,
  type BucketLocationConstraint,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { prisma } from '@/lib/prisma';
import { HttpError } from '@/lib/errors';
import { t } from '@/lib/i18n';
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
      ticketsBucket: created.ticketsBucket,
      backupsBucket: created.backupsBucket,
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
    ticketsBucket: row.ticketsBucket,
    backupsBucket: row.backupsBucket,
    pathStyle: row.pathStyle,
    active: row.active,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Finalidade de uso do storage — define qual bucket é escolhido. */
export type StoragePurpose = 'tickets' | 'backups';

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
 * Erro de configuração — object storage não configurado/ativo. Vira 503
 * pro caller (feature indisponível enquanto o admin não configura).
 */
export class ObjectStorageNotConfiguredError extends HttpError {
  constructor(message = t('backend-core:object_storage.not_configured')) {
    super(503, message);
  }
}

/**
 * Resolve a config gravada num cliente S3 pronto + bucket da finalidade
 * pedida. Lança `ObjectStorageNotConfiguredError` quando faltam credenciais
 * ou bucket. Compartilhado por upload e download (URL assinada).
 *
 * Bucket por finalidade: `ticketsBucket`/`backupsBucket` quando definidos,
 * com fallback pro `defaultBucket`.
 */
async function resolveClient(
  purpose: StoragePurpose,
): Promise<{ client: S3Client; bucket: string; region: string }> {
  const stored = await prisma.objectStorageSettings.findUnique({ where: { id: 1 } });
  if (!stored || !stored.active) {
    throw new ObjectStorageNotConfiguredError(t('backend-core:object_storage.disabled'));
  }
  const endpoint = stored.endpoint ?? '';
  const accessKey = stored.accessKey ?? '';
  const secretKey = stored.secretKey ?? '';
  const region = stored.region ?? 'auto';
  const purposeBucket = purpose === 'tickets' ? stored.ticketsBucket : stored.backupsBucket;
  const bucket = (purposeBucket || stored.defaultBucket) ?? '';
  if (!endpoint || !accessKey || !secretKey) {
    throw new ObjectStorageNotConfiguredError(t('backend-core:object_storage.missing_credentials'));
  }
  if (!bucket) {
    throw new ObjectStorageNotConfiguredError(
      t(
        purpose === 'tickets'
          ? 'backend-core:object_storage.no_bucket_tickets'
          : 'backend-core:object_storage.no_bucket_backups',
      ),
    );
  }
  const client = buildClient({ endpoint, region, accessKey, secretKey, pathStyle: stored.pathStyle });
  return { client, bucket, region };
}

/** Detecta "bucket já existe / já é seu" — torna a criação idempotente. */
function isBucketAlreadyExists(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; Code?: string };
  return (
    e.name === 'BucketAlreadyOwnedByYou' ||
    e.name === 'BucketAlreadyExists' ||
    e.Code === 'BucketAlreadyOwnedByYou' ||
    e.Code === 'BucketAlreadyExists'
  );
}

/**
 * Cria o bucket. `LocationConstraint` só vai quando a região é "real" —
 * AWS us-east-1 exige OMITIR a constraint; "auto" (R2/Magalu) idem.
 */
async function createBucket(client: S3Client, bucket: string, region: string): Promise<void> {
  const useConstraint = region && region !== 'auto' && region !== 'us-east-1';
  await client.send(
    new CreateBucketCommand({
      Bucket: bucket,
      ...(useConstraint
        ? { CreateBucketConfiguration: { LocationConstraint: region as BucketLocationConstraint } }
        : {}),
    }),
  );
  // eslint-disable-next-line no-console
  console.log(`[objectStorage] bucket "${bucket}" criado (region=${region})`);
}

/**
 * Cria um bucket sob demanda usando as credenciais GRAVADAS (botão do admin).
 * Idempotente: se o bucket já existe e é seu, retorna ok sem erro. Não exige
 * que o storage esteja `active` — você pode criar buckets antes de ativar.
 */
export async function createBucketInStorage(
  name: string,
): Promise<{ ok: boolean; created: boolean; error?: string }> {
  const bucket = name.trim();
  if (!bucket) return { ok: false, created: false, error: 'nome do bucket vazio' };

  const stored = await prisma.objectStorageSettings.findUnique({ where: { id: 1 } });
  const endpoint = stored?.endpoint ?? '';
  const accessKey = stored?.accessKey ?? '';
  const secretKey = stored?.secretKey ?? '';
  if (!endpoint || !accessKey || !secretKey) {
    return { ok: false, created: false, error: 'endpoint/credenciais ausentes — salve a config antes' };
  }
  const region = stored?.region ?? 'auto';
  const client = buildClient({
    endpoint,
    region,
    accessKey,
    secretKey,
    pathStyle: stored?.pathStyle ?? true,
  });
  try {
    await createBucket(client, bucket, region);
    return { ok: true, created: true };
  } catch (err) {
    if (isBucketAlreadyExists(err)) return { ok: true, created: false };
    return { ok: false, created: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    client.destroy();
  }
}

/**
 * Faz upload de um objeto pro bucket da finalidade. `key` é a chave completa
 * no bucket (ex: "tickets/<workspaceId>/<uuid>-print.png"). Retorna a key
 * gravada (igual à passada) pra o caller persistir.
 */
export async function uploadObject(opts: {
  purpose: StoragePurpose;
  key: string;
  body: Buffer;
  contentType: string;
}): Promise<{ key: string }> {
  const { client, bucket } = await resolveClient(opts.purpose);
  try {
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: opts.key,
        Body: opts.body,
        ContentType: opts.contentType,
      }),
    );
    return { key: opts.key };
  } finally {
    client.destroy();
  }
}

/**
 * Gera uma URL assinada (GET) de curta duração pra baixar um objeto sem
 * expor credenciais. `expiresSec` default 5 min — suficiente pra o browser
 * seguir o redirect e baixar.
 */
export async function getSignedDownloadUrl(
  purpose: StoragePurpose,
  key: string,
  opts: { expiresSec?: number; filename?: string; inline?: boolean; contentType?: string } = {},
): Promise<string> {
  const { client, bucket } = await resolveClient(purpose);
  try {
    // `inline` renderiza no navegador (preview de img/PDF); o default força
    // download (`attachment`). `filename` preserva o nome em ambos os casos.
    const disposition = opts.inline ? 'inline' : 'attachment';
    const filenamePart = opts.filename ? `; filename="${opts.filename.replace(/"/g, '')}"` : '';
    const cmd = new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      ResponseContentDisposition: `${disposition}${filenamePart}`,
      // No inline, garantir o content-type certo pro browser saber renderizar.
      ...(opts.inline && opts.contentType ? { ResponseContentType: opts.contentType } : {}),
    });
    // Cast: o presigner e o client-s3 podem resolver patches diferentes de
    // @smithy/types na árvore (skew estrutural só no TS — runtime idêntico).
    return await getSignedUrl(client as never, cmd, { expiresIn: opts.expiresSec ?? 300 });
  } finally {
    client.destroy();
  }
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
