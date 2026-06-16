/**
 * Geração de PDF de fatura/recibo com pdfkit.
 *
 * pdfkit fica EXTERNO no bundle (tsup `noExternal` só cobre @repo/*),
 * então acha seus fonts (.afm) no node_modules em runtime — sem
 * problema de bundling. Coletamos os chunks do stream num Buffer pra
 * devolver direto na rota (`res.send(buffer)`).
 */

import PDFDocument from 'pdfkit';
import { prisma } from '@/lib/prisma';

export interface InvoicePdfData {
  number: string; // publicId
  status: string;
  amountCents: number;
  currency: string;
  description: string | null;
  periodStart: Date;
  periodEnd: Date;
  paidAt: Date | null;
  createdAt: Date;
  planName: string | null;
  workspaceName: string | null;
  userEmail: string | null;
  gatewayChargeId: string | null;
}

const ACCENT = '#7c3aed';
const INK = '#18181b';
const MUTED = '#71717a';
const LINE = '#e4e4e7';

function fmtMoney(cents: number, currency: string): string {
  const v = (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${currency === 'BRL' ? 'R$' : currency} ${v}`;
}

function fmtDate(d: Date): string {
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

function statusLabel(s: string): string {
  const map: Record<string, string> = {
    paid: 'PAGA',
    open: 'EM ABERTO',
    draft: 'RASCUNHO',
    void: 'CANCELADA',
    uncollectible: 'INCOBRÁVEL',
  };
  return map[s] ?? s.toUpperCase();
}

/**
 * Carrega uma fatura por `publicId` e monta os dados pro PDF (nome do
 * workspace, e-mail do dono, nome do plano). Quando `workspaceId` é
 * passado, exige que a fatura pertença a ele (escopo do usuário); sem
 * ele, qualquer fatura (uso admin). Retorna null se não encontrar.
 */
export async function loadInvoicePdfData(
  publicId: string,
  opts: { workspaceId?: number } = {},
): Promise<InvoicePdfData | null> {
  const invoice = await prisma.invoice.findUnique({ where: { publicId } });
  if (!invoice) return null;
  if (opts.workspaceId != null && invoice.workspaceId !== opts.workspaceId) return null;

  const [plan, workspace, user] = await Promise.all([
    prisma.plan.findUnique({ where: { id: invoice.planId }, select: { name: true } }),
    prisma.workspace.findUnique({ where: { id: invoice.workspaceId }, select: { name: true } }),
    prisma.user.findFirst({
      where: { workspaceId: invoice.workspaceId },
      orderBy: { id: 'asc' },
      select: { email: true },
    }),
  ]);

  return {
    number: invoice.number ?? invoice.publicId,
    status: invoice.status,
    amountCents: invoice.amountCents,
    currency: invoice.currency,
    description: invoice.description,
    periodStart: invoice.periodStart,
    periodEnd: invoice.periodEnd,
    paidAt: invoice.paidAt,
    createdAt: invoice.createdAt,
    planName: plan?.name ?? null,
    workspaceName: workspace?.name ?? null,
    userEmail: user?.email ?? null,
    gatewayChargeId: invoice.gatewayChargeId,
  };
}

export function buildInvoicePdf(data: InvoicePdfData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = 50;
    const right = 545;

    // ── Cabeçalho ──────────────────────────────────────────────────
    doc.fillColor(ACCENT).fontSize(22).font('Helvetica-Bold').text('sCenter', left, 50);
    doc.fillColor(MUTED).fontSize(9).font('Helvetica').text('scenter.cloud', left, 76);

    doc.fillColor(INK).fontSize(16).font('Helvetica-Bold').text('FATURA', right - 200, 50, { width: 200, align: 'right' });
    doc.fillColor(MUTED).fontSize(9).font('Helvetica').text(`Nº ${data.number}`, right - 200, 72, { width: 200, align: 'right' });
    doc.text(`Emissão: ${fmtDate(data.createdAt)}`, right - 200, 85, { width: 200, align: 'right' });

    // Badge de status
    const isPaid = data.status === 'paid';
    doc
      .fillColor(isPaid ? '#16a34a' : MUTED)
      .fontSize(10)
      .font('Helvetica-Bold')
      .text(statusLabel(data.status), right - 200, 100, { width: 200, align: 'right' });

    doc.moveTo(left, 125).lineTo(right, 125).strokeColor(LINE).lineWidth(1).stroke();

    // ── Cobrar de ──────────────────────────────────────────────────
    doc.fillColor(MUTED).fontSize(9).font('Helvetica-Bold').text('COBRAR DE', left, 145);
    doc.fillColor(INK).fontSize(11).font('Helvetica').text(data.workspaceName ?? '—', left, 160);
    if (data.userEmail) doc.fillColor(MUTED).fontSize(10).text(data.userEmail, left, 176);

    // ── Tabela de itens ────────────────────────────────────────────
    const tableTop = 220;
    doc.fillColor(MUTED).fontSize(9).font('Helvetica-Bold');
    doc.text('DESCRIÇÃO', left, tableTop);
    doc.text('PERÍODO', 300, tableTop);
    doc.text('VALOR', right - 100, tableTop, { width: 100, align: 'right' });
    doc.moveTo(left, tableTop + 16).lineTo(right, tableTop + 16).strokeColor(LINE).stroke();

    const rowY = tableTop + 28;
    doc.fillColor(INK).fontSize(10).font('Helvetica');
    doc.text(data.description ?? data.planName ?? 'Assinatura', left, rowY, { width: 240 });
    doc.fillColor(MUTED).text(`${fmtDate(data.periodStart)} – ${fmtDate(data.periodEnd)}`, 300, rowY, { width: 140 });
    doc.fillColor(INK).text(fmtMoney(data.amountCents, data.currency), right - 100, rowY, { width: 100, align: 'right' });

    // ── Total ──────────────────────────────────────────────────────
    const totalY = rowY + 40;
    doc.moveTo(320, totalY).lineTo(right, totalY).strokeColor(LINE).stroke();
    doc.fillColor(MUTED).fontSize(10).font('Helvetica').text('Total', 320, totalY + 12);
    doc.fillColor(INK).fontSize(14).font('Helvetica-Bold').text(fmtMoney(data.amountCents, data.currency), right - 150, totalY + 9, { width: 150, align: 'right' });

    if (data.paidAt) {
      doc.fillColor('#16a34a').fontSize(9).font('Helvetica').text(`Pago em ${fmtDate(data.paidAt)}`, 320, totalY + 34);
    }

    // ── Rodapé ─────────────────────────────────────────────────────
    const footY = 760;
    doc.moveTo(left, footY).lineTo(right, footY).strokeColor(LINE).stroke();
    doc.fillColor(MUTED).fontSize(8).font('Helvetica');
    doc.text('sCenter · scenter.cloud · Pagamento processado via AbacatePay', left, footY + 8, { width: 350 });
    if (data.gatewayChargeId) {
      doc.text(`Ref: ${data.gatewayChargeId}`, right - 200, footY + 8, { width: 200, align: 'right' });
    }

    doc.end();
  });
}
