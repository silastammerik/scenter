/**
 * Purge job — aplica a política de retenção de atividades.
 *
 * Roda em duas etapas:
 *   1. Apaga atividades com `occurredAt` mais antigo que `retentionDays`
 *   2. Se ainda exceder `retentionMaxRows`, apaga o excesso pelo mais antigo
 *      (mantém o N mais recente)
 *
 * Executa em loop interno (setInterval) ao invés de queue repeatable —
 * é uma operação rápida (1 DELETE com WHERE indexado), não precisa de
 * fan-out e roda no mesmo processo do backend. Evita uma fila a mais
 * pra ops.
 */
import { prisma } from '@/lib/prisma';
import { getSystemSettings } from '@/lib/systemSettings';

const PURGE_INTERVAL_MS = 60 * 60_000; // 1h

export async function runPurgeOnce(): Promise<{
  removedByAge: number;
  removedByCount: number;
}> {
  const s = await getSystemSettings();
  const cutoff = new Date(Date.now() - s.activityRetentionDays * 24 * 60 * 60_000);

  // 1) Por idade
  const ageResult = await prisma.activity.deleteMany({
    where: { occurredAt: { lt: cutoff } },
  });

  // 2) Por contagem — só consulta count primeiro, evita varrer toda tabela
  //    quando estamos dentro do limite.
  const remaining = await prisma.activity.count();
  let removedByCount = 0;
  if (remaining > s.activityRetentionMaxRows) {
    const excess = remaining - s.activityRetentionMaxRows;
    // Pega os ids dos mais antigos (occurredAt asc) até cobrir o excedente.
    // LIMIT explicito evita o N+1 do "find all then delete".
    const oldest = await prisma.activity.findMany({
      orderBy: { occurredAt: 'asc' },
      take: excess,
      select: { id: true },
    });
    if (oldest.length > 0) {
      const res = await prisma.activity.deleteMany({
        where: { id: { in: oldest.map((r) => r.id) } },
      });
      removedByCount = res.count;
    }
  }
  return { removedByAge: ageResult.count, removedByCount };
}

let timer: ReturnType<typeof setInterval> | null = null;

export function startPurgeLoop(): void {
  if (timer) return;
  // Roda uma vez no boot (silencioso se DB ainda tá vazio) e depois a cada hora.
  void runPurgeOnce()
    .then((r) => {
      if (r.removedByAge > 0 || r.removedByCount > 0) {
        console.log(
          `[purge] removidas ${r.removedByAge} por idade + ${r.removedByCount} por contagem`,
        );
      }
    })
    .catch((err) => console.warn('[purge] falhou no boot:', err));
  timer = setInterval(() => {
    void runPurgeOnce()
      .then((r) => {
        if (r.removedByAge > 0 || r.removedByCount > 0) {
          console.log(
            `[purge] removidas ${r.removedByAge} por idade + ${r.removedByCount} por contagem`,
          );
        }
      })
      .catch((err) => console.warn('[purge] falhou:', err));
  }, PURGE_INTERVAL_MS);
}
