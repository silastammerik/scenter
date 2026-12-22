/**
 * Resolve a versão patch mais recente do cPanel publicada DENTRO DO MESMO
 * TIER do servidor.
 *
 * Esquema de versão cPanel: `11.MAJOR.MINOR.PATCH`. O par `MAJOR.MINOR`
 * identifica o tier (LTS / STABLE / RELEASE / CURRENT) — quando o
 * sysadmin escolhe "Long-Term Support" no WHM, ele recebe atualizações
 * dentro de uma combinação MAJOR.MINOR específica (ex.: 11.132.0.x).
 * Mudar pra outro tier (.1.x, .2.x) requer alterar `update_tier` no
 * cpupdate.conf — `upcp --force` NÃO faz isso automaticamente.
 *
 * Por isso a gente agrupa por `MAJOR.MINOR` (não só MAJOR). Caso contrário,
 * sugerimos pro user um upgrade que o `upcp` nunca vai conseguir aplicar.
 *
 * cPanel publica todos os builds em `https://httpupdate.cpanel.net/cpanelsync/`
 * como um diretório Apache/nginx listando pastas `11.MAJOR.MINOR.PATCH/`.
 * A gente raspa o índice, agrupa por `MAJOR.MINOR` e guarda a maior patch
 * publicada em cada tier. Cache em `SystemSettings.latestCpanelVersionsJson`,
 * refresh background a cada ~6h.
 */
import { prisma } from '@/lib/prisma';

const SOURCE_URL = 'https://httpupdate.cpanel.net/cpanelsync/';
const REFRESH_MS = 6 * 60 * 60 * 1000; // 6h
const FETCH_TIMEOUT_MS = 8_000;

/**
 * Mapping `tierKey (MAJOR.MINOR)` → versão `11.MAJOR.MINOR.PATCH` mais
 * recente daquele tier. Ex.: `{ "132.0": "11.132.0.32", "132.1": "11.132.1.9" }`.
 */
export type CpanelVersionMap = Record<string, string>;

// ── Parse helpers ─────────────────────────────────────────────────────────

/** Compara duas versões `11.x.y.z`. Retorna -1/0/1. */
export function compareCpanelVersion(a: string, b: string): number {
  const pa = a.split('.').map((p) => Number.parseInt(p, 10) || 0);
  const pb = b.split('.').map((p) => Number.parseInt(p, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

/**
 * Extrai a chave de tier `MAJOR.MINOR` de `11.132.0.32` → `'132.0'`.
 * Retorna null se formato inválido.
 */
export function tierKeyOf(version: string): string | null {
  const m = version.match(/^11\.(\d+)\.(\d+)\.\d+$/);
  return m && m[1] && m[2] ? `${m[1]}.${m[2]}` : null;
}

/** @deprecated Use {@link tierKeyOf}. Mantido temporariamente pra compat. */
export function majorOf(version: string): string | null {
  return tierKeyOf(version);
}

function parseIndex(html: string): CpanelVersionMap {
  const map: CpanelVersionMap = {};
  // Linhas do tipo: <a href="11.110.0.119/">11.110.0.119/</a>
  const re = /href="(11\.\d+\.\d+\.\d+)\/"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const ver = m[1];
    if (!ver) continue;
    const tier = tierKeyOf(ver);
    if (!tier) continue;
    const current = map[tier];
    if (!current || compareCpanelVersion(ver, current) > 0) {
      map[tier] = ver;
    }
  }
  return map;
}

// ── Fetch + cache ─────────────────────────────────────────────────────────

let cachedMap: CpanelVersionMap | null = null;
let cachedAt = 0;
let inflight: Promise<CpanelVersionMap> | null = null;

async function fetchFromSource(): Promise<CpanelVersionMap> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const resp = await fetch(SOURCE_URL, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'scenter/1.0 (+https://github.com/silastammerik/scenter)' },
    });
    if (!resp.ok) throw new Error(`cpanelsync index HTTP ${resp.status}`);
    const html = await resp.text();
    const map = parseIndex(html);
    if (Object.keys(map).length === 0) {
      throw new Error('cpanelsync index parsed empty — formato mudou?');
    }
    return map;
  } finally {
    clearTimeout(t);
  }
}

async function persist(map: CpanelVersionMap): Promise<void> {
  await prisma.systemSettings.upsert({
    where: { id: 1 },
    update: {
      latestCpanelVersionsJson: JSON.stringify(map),
      latestCpanelVersionsCheckedAt: new Date(),
    },
    create: {
      id: 1,
      latestCpanelVersionsJson: JSON.stringify(map),
      latestCpanelVersionsCheckedAt: new Date(),
    },
  });
}

async function loadFromDb(): Promise<{ map: CpanelVersionMap | null; checkedAt: number }> {
  const row = await prisma.systemSettings.findUnique({
    where: { id: 1 },
    select: { latestCpanelVersionsJson: true, latestCpanelVersionsCheckedAt: true },
  });
  if (!row?.latestCpanelVersionsJson) return { map: null, checkedAt: 0 };
  try {
    const map = JSON.parse(row.latestCpanelVersionsJson) as CpanelVersionMap;
    return { map, checkedAt: row.latestCpanelVersionsCheckedAt?.getTime() ?? 0 };
  } catch {
    return { map: null, checkedAt: 0 };
  }
}

/**
 * Retorna o mapping major→latest. Lê do cache em memória, depois do banco,
 * e só refresca de fato quando passa do TTL. NUNCA lança — em caso de erro
 * retorna o último cache disponível (ou `{}` se nada).
 */
export async function getLatestCpanelVersions(): Promise<CpanelVersionMap> {
  const now = Date.now();
  if (cachedMap && now - cachedAt < REFRESH_MS) return cachedMap;

  // Tenta DB primeiro (sobrevive a restart do processo).
  const fromDb = await loadFromDb();
  if (fromDb.map && now - fromDb.checkedAt < REFRESH_MS) {
    cachedMap = fromDb.map;
    cachedAt = fromDb.checkedAt;
    return cachedMap;
  }

  // Refresh — coalesce concorrência.
  if (!inflight) {
    inflight = (async () => {
      try {
        const fresh = await fetchFromSource();
        cachedMap = fresh;
        cachedAt = Date.now();
        await persist(fresh).catch(() => {
          /* persist é best-effort */
        });
        return fresh;
      } catch (err) {
        console.warn('[cpanelVersion] refresh failed:', (err as Error).message);
        // Fallback pro último DB cache, mesmo se velho.
        if (fromDb.map) {
          cachedMap = fromDb.map;
          cachedAt = fromDb.checkedAt;
          return fromDb.map;
        }
        return {};
      } finally {
        inflight = null;
      }
    })();
  }
  return inflight;
}

/**
 * Dado a versão atual do cPanel, retorna a versão mais nova publicada no
 * MESMO TIER (MAJOR.MINOR) — ou null se já está na mais nova / tier
 * desconhecido / mapping vazio.
 *
 * Crítico: agrupar por tier (não por major) garante que só sugerimos
 * upgrades que `upcp` consegue aplicar sem mudar a configuração de tier
 * do WHM (cpupdate.conf).
 */
export function findLatestInMajor(
  current: string | null | undefined,
  map: CpanelVersionMap,
): string | null {
  if (!current) return null;
  const tier = tierKeyOf(current);
  if (!tier) return null;
  const latest = map[tier];
  if (!latest) return null;
  return compareCpanelVersion(latest, current) > 0 ? latest : null;
}
