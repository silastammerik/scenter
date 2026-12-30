/**
 * CRM — sweep do convite de deploy.
 *
 * Varre workspaces ativos que ainda NÃO têm nenhum servidor com agente
 * conectado (`agentLastSeen = null` em todos) e convida o owner por e-mail
 * numa cadência escalonada→mensal (config em SystemSettings). Para sozinho
 * quando o agente conecta (o workspace sai da query) ou quando o owner faz
 * opt-out pelo link do rodapé.
 *
 * Igual aos outros sweeps (expireTrials, agentOfflineSweep): loop interno
 * com setInterval, sem queue — é volume baixo e idempotente. Só carimba
 * `deployInviteCount`/`deployInviteLastSentAt` quando o e-mail de fato saiu
 * (ok=true), pra não "queimar" um convite com o SMTP desligado.
 */

import { prisma } from '@/lib/prisma';
import { getSystemSettings } from '@/lib/systemSettings';
import { getSmtpSettings } from '@/lib/smtp';
import { publicAppUrl } from '@/lib/publicUrl';
import { pickEmailLocale, parseUserPreferences } from '@/lib/emailI18n';
import {
  nextInviteDueAt,
  parseScheduleDays,
  sendDeployInviteEmail,
} from '@/lib/deployInvite';

const TICK_INTERVAL_MS = 60 * 60_000; // 1h — cadência é por dia, não precisa mais fino

export async function runDeployInviteSweepOnce(): Promise<{ sent: number }> {
  const sys = await getSystemSettings();
  if (!sys.deployInviteEnabled) return { sent: 0 };

  // Sem SMTP ativo o envio seria no-op e só poluiria o EmailLog com falhas.
  // Trata o SMTP desligado como "feature pausada".
  const smtp = await getSmtpSettings();
  if (!smtp.active || !smtp.apiKey) return { sent: 0 };

  // Sem a URL pública da instalação os links do e-mail sairiam quebrados.
  if (!publicAppUrl()) return { sent: 0 };

  const scheduleDays = parseScheduleDays(sys.deployInviteScheduleDays);
  const repeatDays = sys.deployInviteRepeatDays;
  const maxCount = sys.deployInviteMaxCount;
  const brandAccent = (sys.brandAccent || '#f97316').trim();
  const now = new Date();

  const candidates = await prisma.workspace.findMany({
    where: {
      deletedAt: null,
      deployInviteOptOut: false,
      // nenhum servidor com agente que já conectou = "sem deploy"
      servers: { none: { agentLastSeen: { not: null } } },
      ...(maxCount > 0 ? { deployInviteCount: { lt: maxCount } } : {}),
    },
    select: {
      id: true,
      createdAt: true,
      deployInviteCount: true,
      deployInviteLastSentAt: true,
      users: {
        where: { role: 'owner', emailVerifiedAt: { not: null } },
        select: { email: true, name: true, preferencesJson: true },
        take: 1,
      },
    },
  });

  let sent = 0;
  for (const ws of candidates) {
    const owner = ws.users[0];
    if (!owner) continue; // sem owner verificado → ninguém pra convidar

    const due = nextInviteDueAt({
      createdAt: ws.createdAt,
      count: ws.deployInviteCount,
      lastSentAt: ws.deployInviteLastSentAt,
      scheduleDays,
      repeatDays,
      maxCount,
    });
    if (!due || now < due) continue;

    const locale = pickEmailLocale({ preferences: parseUserPreferences(owner.preferencesJson) });
    const res = await sendDeployInviteEmail({
      workspaceId: ws.id,
      to: { email: owner.email, name: owner.name },
      brandAccent,
      locale,
    });
    if (!res.ok) continue; // SMTP falhou nesse envio — tenta de novo no próximo tick

    await prisma.workspace.update({
      where: { id: ws.id },
      data: { deployInviteCount: { increment: 1 }, deployInviteLastSentAt: now },
    });
    sent += 1;
  }

  return { sent };
}

let timer: ReturnType<typeof setInterval> | null = null;
let running = false;

async function tick(): Promise<void> {
  if (running) return; // evita sobreposição se um tick demorar (muitos envios)
  running = true;
  try {
    const { sent } = await runDeployInviteSweepOnce();
    if (sent > 0) console.log(`[deployInviteSweep] ${sent} convite(s) de deploy enviado(s)`);
  } finally {
    running = false;
  }
}

export function startDeployInviteSweepLoop(): void {
  if (timer) return;
  void tick().catch((err) => console.warn('[deployInviteSweep] boot:', err));
  timer = setInterval(() => {
    void tick().catch((err) => console.warn('[deployInviteSweep] tick:', err));
  }, TICK_INTERVAL_MS);
}
