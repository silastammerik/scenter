import {
  OpenAPIRegistry,
  OpenApiGeneratorV31,
  extendZodWithOpenApi,
} from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { publicApiUrl, publicAppUrl } from '@/lib/publicUrl';

extendZodWithOpenApi(z);

export const registry = new OpenAPIRegistry();

// Security scheme — API key via X-API-Key header. Documentado uma vez,
// referenciado em cada endpoint via `security: [{ ApiKeyAuth: [] }]`.
registry.registerComponent('securitySchemes', 'ApiKeyAuth', {
  type: 'apiKey',
  in: 'header',
  name: 'X-API-Key',
  description: 'Gere em /account/api-keys. Formato: `sk_...`',
});

// ─── DTO schemas reutilizáveis ─────────────────────────────────────────

export const ErrorSchema = registry.register(
  'Error',
  z.object({
    error: z.string().openapi({ example: 'validation_error' }),
    message: z.string().openapi({ example: 'payload inválido' }),
    details: z.unknown().optional(),
  }),
);

export const ServerSummarySchema = registry.register(
  'ServerSummary',
  z.object({
    id: z.string().openapi({ example: 'clz7v...' }),
    label: z.string(),
    hostname: z.string(),
    group: z.string().nullable(),
    mode: z.enum(['pending', 'agent-only', 'whm-only', 'both']),
    createdAt: z.string().datetime(),
    lastCheckedAt: z.string().datetime().nullable(),
    lastError: z.string().nullable(),
    agent: z.object({
      installed: z.boolean(),
      online: z.boolean(),
      lastSeenAt: z.string().datetime().nullable(),
      version: z.string().nullable(),
    }),
    latestSnapshot: z
      .object({
        collectedAt: z.string().datetime(),
        cpuPct: z.number().nullable(),
        loadAvg1: z.number().nullable(),
        ramTotalKB: z.number().nullable(),
        ramUsedKB: z.number().nullable(),
        uptimeSec: z.number().nullable(),
        accountsTotal: z.number().nullable(),
        source: z.enum(['agent', 'whm', 'merged']),
      })
      .nullable()
      .describe('Subconjunto do snapshot mais recente. Use /servers/{id} pra payload completo.'),
  }),
);

export const CreateServerSchema = registry.register(
  'CreateServer',
  z.object({
    label: z.string().min(1).max(80),
    hostname: z.string().min(3).max(255),
    group: z.string().max(80).nullable().optional(),
  }),
);

export const UpdateServerSchema = registry.register(
  'UpdateServer',
  z.object({
    label: z.string().min(1).max(80).optional(),
    hostname: z.string().min(3).max(255).optional(),
    group: z.string().max(80).nullable().optional(),
  }),
);

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
});

// ─── Path registrations ────────────────────────────────────────────────

registry.registerPath({
  method: 'get',
  path: '/api/v1/servers',
  summary: 'List servers',
  description: 'Lista todos os servidores do workspace dono da API key.',
  tags: ['Servers'],
  security: [{ ApiKeyAuth: [] }],
  responses: {
    200: {
      description: 'OK',
      content: { 'application/json': { schema: z.array(ServerSummarySchema) } },
    },
    401: errorResponse('API key inválida'),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/servers/{id}',
  summary: 'Get server',
  description: 'Devolve o servidor com o snapshot mais recente completo.',
  tags: ['Servers'],
  security: [{ ApiKeyAuth: [] }],
  request: {
    params: z.object({ id: z.string().openapi({ description: 'publicId do servidor' }) }),
  },
  responses: {
    200: {
      description: 'OK',
      content: { 'application/json': { schema: ServerSummarySchema } },
    },
    401: errorResponse('API key inválida'),
    404: errorResponse('servidor não encontrado'),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/servers',
  summary: 'Create server',
  description: 'Cria um servidor agent-first. A resposta inclui o `agentToken` pra instalação do agent.',
  tags: ['Servers'],
  security: [{ ApiKeyAuth: [] }],
  request: {
    body: {
      content: { 'application/json': { schema: CreateServerSchema } },
    },
  },
  responses: {
    201: {
      description: 'Criado',
      content: {
        'application/json': {
          schema: ServerSummarySchema.extend({ agentToken: z.string() }),
        },
      },
    },
    400: errorResponse('payload inválido'),
    401: errorResponse('API key inválida'),
    409: errorResponse('conflito (hostname já existe no workspace)'),
  },
});

registry.registerPath({
  method: 'patch',
  path: '/api/v1/servers/{id}',
  summary: 'Update server',
  tags: ['Servers'],
  security: [{ ApiKeyAuth: [] }],
  request: {
    params: z.object({ id: z.string() }),
    body: { content: { 'application/json': { schema: UpdateServerSchema } } },
  },
  responses: {
    200: { description: 'OK', content: { 'application/json': { schema: ServerSummarySchema } } },
    401: errorResponse('API key inválida'),
    404: errorResponse('servidor não encontrado'),
  },
});

registry.registerPath({
  method: 'delete',
  path: '/api/v1/servers/{id}',
  summary: 'Delete server',
  tags: ['Servers'],
  security: [{ ApiKeyAuth: [] }],
  request: { params: z.object({ id: z.string() }) },
  responses: {
    204: { description: 'Deletado' },
    401: errorResponse('API key inválida'),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/servers/{id}/history',
  summary: 'Time-series metrics',
  description:
    'Devolve séries temporais bucketizadas (CPU, RAM, load, ping, disk). Janela padrão: última hora.',
  tags: ['Servers'],
  security: [{ ApiKeyAuth: [] }],
  request: {
    params: z.object({ id: z.string() }),
    query: z.object({
      sinceMin: z.coerce.number().int().min(5).max(10080).optional().openapi({
        description: 'Janela em minutos (5..10080 = 7 dias). Default 60.',
      }),
      metrics: z.string().optional().openapi({
        description: 'CSV: cpuPct,ramPct,loadAvg1,pingLatencyMs,connCount,diskUsedPct',
      }),
    }),
  },
  responses: {
    200: {
      description: 'OK',
      content: {
        'application/json': {
          schema: z.object({
            serverId: z.number(),
            since: z.string().datetime(),
            until: z.string().datetime(),
            bucketSec: z.number(),
            series: z.array(
              z.object({
                metric: z.string(),
                unit: z.string(),
                current: z.number().nullable(),
                min: z.number().nullable(),
                max: z.number().nullable(),
                points: z.array(
                  z.object({ t: z.string().datetime(), v: z.number().nullable() }),
                ),
              }),
            ),
          }),
        },
      },
    },
    401: errorResponse('API key inválida'),
    404: errorResponse('servidor não encontrado'),
  },
});

let cachedSpec: object | null = null;

export function buildOpenApiSpec(): object {
  if (cachedSpec) return cachedSpec;
  const generator = new OpenApiGeneratorV31(registry.definitions);
  const apiUrl = publicApiUrl() || publicAppUrl();
  cachedSpec = generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'sCenter API',
      version: '1.0.0',
      description:
        'API pública do sCenter pra integração de terceiros. Autenticação por API key (`X-API-Key`).',
      contact: { name: 'sCenter', url: 'https://github.com/silastammerik/scenter' },
    },
    servers: [
      ...(apiUrl ? [{ url: apiUrl, description: 'Produção' }] : []),
      { url: 'http://localhost:3000', description: 'Dev local' },
    ],
    tags: [{ name: 'Servers', description: 'CRUD e métricas de servidores' }],
  });
  return cachedSpec;
}
