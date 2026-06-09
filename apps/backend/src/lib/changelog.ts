/**
 * Parser do CHANGELOG.md (gerado pelo release-please) → JSON estruturado pro
 * frontend renderizar a área "Novidades" sem precisar de markdown.
 *
 * Formato esperado (release-please):
 *   ## [1.1.0](compareUrl) (2026-06-09)
 *   ### Features
 *   * **scope:** descrição ([sha](commitUrl))
 *   ### Bug Fixes
 *   * ...
 *
 * Lê o arquivo de disco (copiado pra imagem) e cacheia em memória — o changelog
 * só muda num deploy de release, então cache simples basta.
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';

export interface ChangelogItem {
  /** Descrição (sem o escopo nem o link do commit). */
  text: string;
  /** Escopo do conventional commit (ex.: "auth", "cve") ou null. */
  scope: string | null;
  /** Link do commit no GitHub, se presente. */
  commitUrl: string | null;
}

export interface ChangelogGroup {
  /** "Features", "Bug Fixes", etc. */
  title: string;
  items: ChangelogItem[];
}

export interface ChangelogEntry {
  version: string;
  /** Data (string como no arquivo, ex.: "2026-06-09") ou null. */
  date: string | null;
  /** URL de comparação da release, se presente. */
  url: string | null;
  groups: ChangelogGroup[];
}

export interface ChangelogResult {
  entries: ChangelogEntry[];
  /** Versão mais recente (topo do arquivo) — usada pro badge "novidade". */
  latest: string | null;
}

const CHANGELOG_PATH = path.resolve(process.cwd(), 'CHANGELOG.md');

let cache: ChangelogResult | null = null;

const VERSION_RE = /^##\s+\[?([0-9][^\]\s)]*)\]?(?:\(([^)]+)\))?(?:\s*\(([^)]+)\))?/;
const GROUP_RE = /^###\s+(.+?)\s*$/;
// "* **scope:** texto ([sha](url))"  — scope e link são opcionais.
const ITEM_RE = /^\s*[*-]\s+(?:\*\*([^:*]+):\*\*\s*)?(.*?)\s*(?:\(\[[^\]]+\]\(([^)]+)\)\))?\s*$/;

function parseChangelog(raw: string): ChangelogEntry[] {
  const entries: ChangelogEntry[] = [];
  let cur: ChangelogEntry | null = null;
  let group: ChangelogGroup | null = null;

  for (const line of raw.split('\n')) {
    const v = VERSION_RE.exec(line);
    if (line.startsWith('## ') && v) {
      cur = { version: v[1] ?? '', url: v[2] ?? null, date: v[3] ?? null, groups: [] };
      entries.push(cur);
      group = null;
      continue;
    }
    if (!cur) continue;
    const g = GROUP_RE.exec(line);
    if (g) {
      group = { title: g[1] ?? '', items: [] };
      cur.groups.push(group);
      continue;
    }
    if ((line.startsWith('* ') || line.startsWith('- ')) && group) {
      const m = ITEM_RE.exec(line);
      if (m && (m[2] ?? '').trim()) {
        group.items.push({
          scope: m[1]?.trim() || null,
          text: (m[2] ?? '').trim(),
          commitUrl: m[3] ?? null,
        });
      }
    }
  }
  return entries;
}

export async function getChangelog(): Promise<ChangelogResult> {
  if (cache) return cache;
  let raw = '';
  try {
    raw = await readFile(CHANGELOG_PATH, 'utf8');
  } catch {
    cache = { entries: [], latest: null };
    return cache;
  }
  const entries = parseChangelog(raw);
  cache = { entries, latest: entries[0]?.version ?? null };
  return cache;
}
