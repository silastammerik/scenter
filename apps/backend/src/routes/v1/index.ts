import { Router } from 'express';
import { apiReference } from '@scalar/express-api-reference';
import serversRouter from '@/routes/servers';
import { requireApiKey } from '@/middlewares/requireApiKey';
import { buildOpenApiSpec } from '@/lib/openapi';

const v1 = Router();

// Reusa o router de servers existente — só troca a auth (JWT → API key).
// Endpoints públicos da v1 são um subconjunto: list, get, create, patch,
// delete, history, snapshot. Os outros (tasks, regenerate-agent-token,
// whm-credentials) ficam fora do contrato público por enquanto.
v1.use('/servers', requireApiKey, serversRouter);

// JSON spec — terceiros podem gerar SDK a partir disso.
v1.get('/openapi.json', (_req, res) => {
  res.json(buildOpenApiSpec());
});

// UI navegável.
v1.use(
  '/docs',
  apiReference({
    content: buildOpenApiSpec() as Record<string, unknown>,
    theme: 'default',
  }),
);

export default v1;
