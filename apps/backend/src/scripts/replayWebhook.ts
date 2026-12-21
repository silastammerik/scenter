/**
 * Replay manual de um webhook salvo — recuperação de pagamento que ficou
 * preso por bug de parsing já corrigido. Reprocessa o payload REAL
 * armazenado em BillingWebhookEvent pelo código atual (mesmo caminho do
 * receiver), com guarda de idempotência.
 *
 * Uso: tsx src/scripts/replayWebhook.ts <workspaceId>
 * Reprocessa o subscription.completed mais recente daquele workspace,
 * só se a subscription ainda estiver com plano pendente.
 */

import { prisma } from '@/lib/prisma';
import { processAbacateEvent } from '@/lib/gateways/abacatepay/adapter';

async function main() {
  const wid = Number.parseInt(process.argv[2] ?? '', 10);
  if (!Number.isFinite(wid)) {
    console.error('uso: replayWebhook.ts <workspaceId>');
    process.exit(1);
  }

  const sub = await prisma.workspaceSubscription.findUnique({ where: { workspaceId: wid } });
  if (!sub) throw new Error(`workspace ${wid} sem subscription`);
  if (sub.pendingPlanId == null) {
    console.log(`ws${wid}: nada pendente (já aplicado?). Abortando sem efeito.`);
    return;
  }

  // Acha o subscription.completed cujo payload referencia este workspace.
  const events = await prisma.billingWebhookEvent.findMany({
    where: { provider: 'abacatepay', eventType: 'subscription.completed' },
    orderBy: { receivedAt: 'desc' },
  });
  const target = events.find((e) => {
    try {
      const d = JSON.parse(e.payloadJson)?.data;
      const ext = d?.checkout?.externalId ?? d?.subscription?.externalId;
      const metaWs = d?.checkout?.metadata?.workspaceId;
      return ext === `ws-${wid}` || metaWs === String(wid);
    } catch {
      return false;
    }
  });
  if (!target) throw new Error(`nenhum subscription.completed encontrado para ws-${wid}`);

  const ev = JSON.parse(target.payloadJson);
  console.log(`reprocessando evento ${target.eventId} (recebido ${target.receivedAt.toISOString()})…`);
  const msg = await processAbacateEvent(ev.event, ev.data);
  await prisma.billingWebhookEvent.update({
    where: { id: target.id },
    data: { processedAt: new Date(), error: msg.startsWith('noop') ? msg : null },
  });
  console.log('resultado:', msg);
}

main()
  .catch((err) => {
    console.error('replay falhou:', err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
