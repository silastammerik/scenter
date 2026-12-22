/**
 * Helpers do roadmap público: constantes de status, serializador row→DTO e
 * tradução por IA (título/descrição → pt-BR/en/es). Compartilhado pelos
 * handlers de usuário e admin em `routes/roadmap`.
 */
import { isSupportedLocale, listLocales, localeMeta, SOURCE_LOCALE } from '@/lib/i18n';
import { prisma } from '@/lib/prisma';
import { HttpError } from '@/lib/errors';
import { aiChatMessages, mergeConfig } from '@/lib/ai';
import { getSystemSettings } from '@/lib/systemSettings';
import type { RoadmapItemDTO, RoadmapStatus, RoadmapTranslation } from '@repo/types';

/** Status que aparecem no board público (qualquer usuário logado vê). */
export const PUBLIC_STATUSES: RoadmapStatus[] = [
  'analyzing',
  'planned',
  'in_progress',
  'done',
];

/** Status que aceitam voto novo. `done` é exibido mas read-only. */
export const VOTABLE_STATUSES: RoadmapStatus[] = ['analyzing', 'planned', 'in_progress'];

/** Todos os status válidos — usado pra validar patches do admin. */
export const ALL_STATUSES: RoadmapStatus[] = [
  'pending',
  'analyzing',
  'planned',
  'in_progress',
  'done',
  'declined',
];

/** Idiomas-alvo da tradução automática: todos os disponíveis em locales/. */
export function targetLocales(): string[] {
  return listLocales();
}

/** Nome do idioma em inglês pra usar em prompts (ex: "Brazilian Portuguese"). */
function promptLanguageName(locale: string): string {
  const meta = localeMeta(locale);
  return meta.englishName ?? meta.name;
}

/** Row mínima (com includes) que o serializador espera. */
export interface RoadmapRow {
  publicId: string;
  title: string;
  description: string | null;
  status: string;
  adminNote: string | null;
  sourceLocale: string | null;
  translationsJson: string | null;
  createdAt: Date;
  updatedAt: Date;
  creator?: { name: string } | null;
  _count?: { votes: number };
}

/** Só o primeiro nome — evita expor nome completo de quem sugeriu. */
function firstName(full: string | null | undefined): string | null {
  if (!full) return null;
  const first = full.trim().split(/\s+/)[0];
  return first && first.length > 0 ? first : null;
}

/** Lê o JSON de traduções de forma defensiva (qualquer lixo → {}). */
function parseTranslations(json: string | null): Record<string, RoadmapTranslation> {
  if (!json) return {};
  try {
    const obj = JSON.parse(json) as unknown;
    if (!obj || typeof obj !== 'object') return {};
    const out: Record<string, RoadmapTranslation> = {};
    for (const [loc, val] of Object.entries(obj as Record<string, unknown>)) {
      if (val && typeof val === 'object') {
        const t = (val as { title?: unknown }).title;
        const d = (val as { description?: unknown }).description;
        if (typeof t === 'string' && t.length > 0) {
          out[loc] = { title: t, description: typeof d === 'string' && d.length > 0 ? d : null };
        }
      }
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * Serializa um item do roadmap. `votedByMe` vem de fora. `includeAuthor` só é
 * true em contexto admin (moderação) — no board público o autor é omitido.
 */
export function toRoadmapItemDTO(
  row: RoadmapRow,
  votedByMe: boolean,
  opts: { includeAuthor?: boolean } = {},
): RoadmapItemDTO {
  return {
    id: row.publicId,
    title: row.title,
    description: row.description,
    status: row.status as RoadmapStatus,
    voteCount: row._count?.votes ?? 0,
    votedByMe,
    adminNote: row.adminNote,
    authorName: opts.includeAuthor ? firstName(row.creator?.name) : null,
    sourceLocale: row.sourceLocale,
    translations: parseTranslations(row.translationsJson),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// ── Tradução por IA ────────────────────────────────────────────────────

/** Lançado quando a IA não está configurada/ativa em Admin → IA. */
export class RoadmapTranslationUnavailable extends HttpError {
  constructor() {
    super(409, 'IA não configurada — ative um provedor em Admin → IA pra traduzir.');
  }
}

type TranslationMap = Record<string, RoadmapTranslation>;

function buildPrompt(title: string, description: string | null): string {
  const locales = targetLocales();
  const languages = locales.map((l) => `"${l}" (${promptLanguageName(l)})`).join(', ');
  const shape = `{${locales.map((l) => `"${l}":{"title":"…","description":"…"}`).join(',')}}`;
  return [
    `Traduza o título e a descrição de uma sugestão de feature de software para ${locales.length} idiomas:`,
    `${languages}.`,
    'Preserve termos técnicos, nomes de produtos e siglas. Não adicione comentários.',
    'Responda SOMENTE com um objeto JSON válido, sem markdown e sem cercas de código,',
    'exatamente neste formato:',
    shape,
    'Se a descrição estiver vazia, use "" no campo description.',
    '',
    `Título: «${title}»`,
    `Descrição: «${description ?? ''}»`,
  ].join('\n');
}

/** Extrai e valida o mapa de traduções da resposta crua da IA. */
function parseTranslationReply(reply: string): TranslationMap {
  const cleaned = reply.replace(/```json/gi, '').replace(/```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) {
    throw new HttpError(502, 'tradução: resposta da IA sem JSON');
  }
  let obj: unknown;
  try {
    obj = JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    throw new HttpError(502, 'tradução: JSON inválido da IA');
  }
  const map: TranslationMap = {};
  for (const loc of targetLocales()) {
    const entry = (obj as Record<string, unknown>)?.[loc] as
      | { title?: unknown; description?: unknown }
      | undefined;
    if (entry && typeof entry.title === 'string' && entry.title.trim().length > 0) {
      const desc = typeof entry.description === 'string' ? entry.description.trim() : '';
      map[loc] = { title: entry.title.trim(), description: desc.length > 0 ? desc : null };
    }
  }
  if (Object.keys(map).length === 0) {
    throw new HttpError(502, 'tradução: nenhuma tradução válida na resposta');
  }
  return map;
}

/**
 * Gera as traduções via IA e persiste no item. Lança
 * `RoadmapTranslationUnavailable` (409) se a IA estiver desligada, ou
 * HttpError(502) se a resposta da IA for inválida.
 */
export async function translateAndStore(
  itemId: number,
  title: string,
  description: string | null,
): Promise<void> {
  const s = await prisma.aISettings.findUnique({ where: { id: 1 } });
  if (!s || !s.active) throw new RoadmapTranslationUnavailable();
  const cfg = mergeConfig(s, {});
  // Saída = N idiomas × (título + descrição) + JSON. A descrição vai até 2000
  // chars; com acentuação (pt/es) isso passa fácil de 1000 tokens. Dimensiona
  // o cap pelo tamanho do input pra não truncar o JSON (e cair em 502).
  const scale = Math.max(1, targetLocales().length / 3);
  const maxTokens = Math.min(
    Math.round(4000 * scale),
    Math.round((1200 + Math.ceil((title.length + (description?.length ?? 0)) * 2.5)) * scale),
  );
  const { reply } = await aiChatMessages(
    cfg,
    [{ role: 'user', content: buildPrompt(title, description) }],
    maxTokens,
  );
  const map = parseTranslationReply(reply);
  await prisma.roadmapItem.update({
    where: { id: itemId },
    data: { translationsJson: JSON.stringify(map) },
  });
}

// ── Geração de descrição por IA ────────────────────────────────────────

/** Lançado quando o toggle de gerar descrição está desligado (Admin → Sistema). */
export class RoadmapDescribeDisabled extends HttpError {
  constructor() {
    super(409, 'geração de descrição por IA está desativada — ative em Admin → Sistema.');
  }
}

function buildDescribePrompt(title: string, locale: string): string {
  const lang = promptLanguageName(isSupportedLocale(locale) ? locale : SOURCE_LOCALE);
  return [
    'Um usuário está sugerindo uma feature de software para o sCenter, uma',
    'plataforma de monitoramento de servidores Linux (CVEs, hardening, backups,',
    'alertas). A partir do TÍTULO da feature, escreva uma descrição curta e',
    `clara, de 1 a 2 frases, em ${lang}, explicando o que a feature faz e por`,
    'que é útil — do ponto de vista de quem pede. Responda APENAS com a',
    'descrição: sem aspas, sem markdown e sem repetir o título.',
    '',
    `Título: «${title}»`,
  ].join('\n');
}

/**
 * Gera uma descrição curta a partir do título, no idioma do usuário. Lança
 * `RoadmapTranslationUnavailable` (409) se a IA estiver desligada. NÃO checa o
 * toggle do admin — isso é responsabilidade do handler (que carrega o setting).
 */
export async function generateDescription(title: string, locale: string): Promise<string> {
  const s = await prisma.aISettings.findUnique({ where: { id: 1 } });
  if (!s || !s.active) throw new RoadmapTranslationUnavailable();
  const cfg = mergeConfig(s, {});
  const { reply } = await aiChatMessages(
    cfg,
    [{ role: 'user', content: buildDescribePrompt(title, locale) }],
    300,
  );
  // Limpa cercas de código, colapsa quebras de linha/espaços múltiplos numa
  // linha só (descrição é prosa curta) e tira aspas/«» que o modelo embrulha.
  const cleaned = reply
    .replace(/```/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["'«»]+|["'«»]+$/g, '')
    .trim();
  if (!cleaned) throw new HttpError(502, 'descrição: resposta vazia da IA');
  return cleaned;
}

/** O que a IA habilita no roadmap — o front decide quais botões mostrar. */
export async function getRoadmapCapabilities(): Promise<{ aiDescribe: boolean; aiTranslate: boolean }> {
  const [ai, sys] = await Promise.all([
    prisma.aISettings.findUnique({ where: { id: 1 } }),
    getSystemSettings(),
  ]);
  const aiActive = !!ai && ai.active;
  return { aiTranslate: aiActive, aiDescribe: aiActive && sys.roadmapAiDescribe };
}
