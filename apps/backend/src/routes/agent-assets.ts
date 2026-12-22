import { Router, type Request, type Response, type NextFunction } from 'express';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { ValidationError } from '@/lib/errors';

const router = Router();

// Agent assets ship with the backend repo. In dev (tsx, this file at
// src/routes/) they live at ../assets. In prod (tsup-bundled to dist/index.js)
// the build step copies them to dist/assets/ (one folder over from this file).
// Try a couple of candidate paths so both modes work.
const HERE = dirname(fileURLToPath(import.meta.url));
const ASSETS_CANDIDATES = [
  join(HERE, 'assets'),       // prod: dist/index.js → dist/assets/
  join(HERE, '..', 'assets'), // dev:  src/routes/agent-assets.ts → src/assets/
];

function findAsset(name: string): string {
  for (const dir of ASSETS_CANDIDATES) {
    const p = join(dir, name);
    if (existsSync(p)) return p;
  }
  throw new Error(`asset não encontrado: ${name} (tentei ${ASSETS_CANDIDATES.join(', ')})`);
}

function readAsset(name: string): string {
  // Resolved synchronously at request time so dev edits are picked up without
  // a backend restart. Files are tiny (KB-range), no cost.
  return readFileSync(findAsset(name), 'utf8');
}

/**
 * SHA256 do asset, pra verificação de integridade no lado do agente.
 * O agente roda como ROOT na máquina do cliente: um download adulterado
 * (middlebox maliciosa, backend comprometido parcialmente) viraria
 * código arbitrário em produção. HTTPS protege o caminho, o hash é a
 * defesa em profundidade — o agente compara e aborta se não bater.
 *
 *   • GET /agent/agent.sh   → header `X-Scenter-SHA256` (instalação)
 *   • GET /agent/version    → campo `sha256` no JSON (auto-update)
 */
function sha256Hex(name: string): string {
  return createHash('sha256').update(readAsset(name), 'utf8').digest('hex');
}

// A base que o install.sh grava em /etc/scenter/base (e de onde o agent
// baixa tudo que roda como root) vem SEMPRE do host que o próprio curl
// acessou — nunca de query string. Um `?base=` aceito aqui virava injeção
// de shell (aspa no valor) ou apontava o agent pra servidor de terceiro,
// com um link do domínio oficial. A regex barra qualquer coisa fora de
// esquema://host[:porta].
const BASE_URL_RE = /^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/;

/**
 * Monta um instalador (install.sh ou install.ps1) trocando os dois
 * placeholders. As guardas valem pros dois sistemas: o token só entra se
 * casar com o formato exato e a base sai do host da própria requisição.
 * Sem token, o script cai no fluxo de device-code.
 */
export function renderInstaller(
  template: string,
  tokenRaw: string,
  baseUrl: string,
): string {
  let token = '';
  if (tokenRaw) {
    if (!/^sct_agent_[A-Za-z0-9_-]+$/.test(tokenRaw)) {
      throw new ValidationError('token inválido');
    }
    token = tokenRaw;
  }
  if (!BASE_URL_RE.test(baseUrl)) {
    throw new ValidationError('host inválido');
  }
  return template
    .replaceAll('__SCENTER_TOKEN__', token)
    .replaceAll('__SCENTER_BASE__', baseUrl);
}

router.get('/install.sh', (req: Request, res: Response, next: NextFunction) => {
  try {
    // Tokenless install (vindo da landing): script entra no fluxo de
    // device-code. Token vira string vazia — o install.sh detecta isso
    // e chama POST /api/agent/device-code.
    const body = renderInstaller(
      readAsset('install.sh'),
      (req.query.token ?? '').toString(),
      `${req.protocol}://${req.get('host')}`,
    );
    res.setHeader('Content-Type', 'text/x-shellscript; charset=utf-8');
    res.send(body);
  } catch (err) {
    next(err);
  }
});

// ─── Agente Windows (PowerShell) ─────────────────────────────────────
// Mesmas regras do Linux. O instalador roda via `irm ... | iex` num
// PowerShell elevado; os outros dois são baixados e conferidos por hash.
// O token vai na query e por isso a resposta nunca pode ficar em cache.
router.get('/install.ps1', (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = renderInstaller(
      readAsset('install.ps1'),
      (req.query.token ?? '').toString(),
      `${req.protocol}://${req.get('host')}`,
    );
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(body);
  } catch (err) {
    next(err);
  }
});

router.get('/agent.ps1', (_req, res, next) => {
  try {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('X-Scenter-SHA256', sha256Hex('agent.ps1'));
    res.send(readAsset('agent.ps1'));
  } catch (err) {
    next(err);
  }
});

router.get('/uninstall.ps1', (_req, res, next) => {
  try {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(readAsset('uninstall.ps1'));
  } catch (err) {
    next(err);
  }
});

/** Extrai a versão do agent.ps1 (linha `$AgentVersion = "x.y.z"`). */
export function parseWindowsAgentVersion(script: string): string | null {
  const m = script.match(/^\$AgentVersion = "(\d+(?:\.\d+){1,3})"/m);
  return m ? m[1]! : null;
}

let cachedWindowsVersion: string | null = null;
function readWindowsAgentVersion(): string {
  if (cachedWindowsVersion) return cachedWindowsVersion;
  const v = parseWindowsAgentVersion(readAsset('agent.ps1'));
  if (!v) throw new Error('$AgentVersion não encontrado em agent.ps1');
  cachedWindowsVersion = v;
  return v;
}

// Rota separada de /agent/version de propósito: o agente Linux lê aquele
// JSON com sed e qualquer chave nova ali poderia confundi-lo. O agente
// Windows confere o sha256 antes de trocar o próprio arquivo.
router.get('/version/windows', (_req, res, next) => {
  try {
    res.json({
      version: readWindowsAgentVersion(),
      sha256: sha256Hex('agent.ps1'),
    });
  } catch (err) {
    next(err);
  }
});

router.get('/agent.sh', (_req, res, next) => {
  try {
    const body = readAsset('agent.sh');
    res.setHeader('Content-Type', 'text/x-shellscript; charset=utf-8');
    // Hash esperado do script — o install.sh captura o header e confere
    // o sha256 do arquivo baixado antes de executar.
    res.setHeader('X-Scenter-SHA256', sha256Hex('agent.sh'));
    res.send(body);
  } catch (err) {
    next(err);
  }
});

// Versão atual do agent — usada pelo auto-update. Lê o asset agent.sh e
// extrai a linha `AGENT_VERSION="x.y.z"`. Cache em memória pra não bater no
// disco a cada heartbeat (a versão só muda quando reiniciamos o backend
// com asset novo).
let cachedVersion: string | null = null;
function readAgentVersion(): string {
  if (cachedVersion) return cachedVersion;
  const body = readAsset('agent.sh');
  const m = body.match(/^AGENT_VERSION="([^"]+)"/m);
  if (!m) throw new Error('AGENT_VERSION não encontrado em agent.sh');
  cachedVersion = m[1]!;
  return cachedVersion;
}

router.get('/version', (_req, res, next) => {
  try {
    // `sha256` = hash esperado do agent.sh atual. O auto-update do agente
    // baixa o script e confere contra ele ANTES de sobrescrever a versão
    // em produção (integridade — aborta o update se não bater).
    res.json({
      version: readAgentVersion(),
      sha256: sha256Hex('agent.sh'),
    });
  } catch (err) {
    next(err);
  }
});

router.get('/uninstall.sh', (_req, res, next) => {
  try {
    res.setHeader('Content-Type', 'text/x-shellscript; charset=utf-8');
    res.send(readAsset('uninstall.sh'));
  } catch (err) {
    next(err);
  }
});

export default router;
