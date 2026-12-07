import { sequelize } from '../db';
import { runUnscoped } from '../tenant/context';

// Billing (platform_invoices, migration 20261207130000): manual invoicing —
// create a draft for an organization, issue it, mark it paid (or void it).
// A payment gateway can feed the same table later. Server only.

export type InvoiceStatus = 'draft' | 'issued' | 'paid' | 'void';
export const INVOICE_STATUSES: InvoiceStatus[] = ['draft', 'issued', 'paid', 'void'];

export interface Invoice {
  id: string;
  number: string;
  organization_id: string;
  organization_name: string;
  plan_id: string | null;
  period_start: string;
  period_end: string;
  amount: number;
  gst_rate: number;
  gst_amount: number;
  total: number;
  status: InvoiceStatus;
  due_date: string | null;
  issued_at: string | null;
  paid_at: string | null;
  payment_ref: string;
  notes: string;
  created_at: string;
}

/** Pure: GST and total, to the paisa. */
export function invoiceTotals(amount: number, gstRate: number): { gstAmount: number; total: number } {
  const gstAmount = Math.round(amount * gstRate) / 100;
  return { gstAmount, total: Math.round((amount + gstAmount) * 100) / 100 };
}

/** Pure: "MIQ-2026-0007". */
export function formatInvoiceNumber(year: number, seq: number): string {
  return `MIQ-${year}-${String(seq).padStart(4, '0')}`;
}

/** Pure: may an invoice move from one status to another? */
export function canTransition(from: InvoiceStatus, to: InvoiceStatus): boolean {
  if (from === to) return false;
  if (from === 'draft') return to === 'issued' || to === 'void';
  if (from === 'issued') return to === 'paid' || to === 'void';
  return false; // paid and void are final
}

export class InvoiceInputError extends Error {}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function parseInvoiceInput(raw: Record<string, unknown>) {
  const s = (k: string) => (typeof raw[k] === 'string' ? (raw[k] as string).trim() : '');
  const organizationId = s('organizationId');
  const periodStart = s('periodStart');
  const periodEnd = s('periodEnd');
  const dueDate = s('dueDate');
  const amount = Number(raw.amount);
  const gstRate = raw.gstRate === undefined || raw.gstRate === '' ? 18 : Number(raw.gstRate);
  if (!/^[0-9a-f-]{36}$/i.test(organizationId)) throw new InvoiceInputError('Pick an organization.');
  if (!DATE_RE.test(periodStart) || !DATE_RE.test(periodEnd) || periodEnd < periodStart) throw new InvoiceInputError('Billing period dates are not valid.');
  if (dueDate && !DATE_RE.test(dueDate)) throw new InvoiceInputError('Due date is not valid.');
  if (!Number.isFinite(amount) || amount <= 0) throw new InvoiceInputError('Amount must be more than 0.');
  if (!Number.isFinite(gstRate) || gstRate < 0 || gstRate > 28) throw new InvoiceInputError('GST rate: 0–28%.');
  return { organizationId, periodStart, periodEnd, dueDate: dueDate || null, amount: Math.round(amount * 100) / 100, gstRate, planId: s('planId') || null, notes: s('notes').slice(0, 1000) };
}

async function select<T>(sql: string, replacements: Record<string, unknown> = {}): Promise<T[]> {
  return (await runUnscoped(() => sequelize.query(sql, { replacements, type: 'SELECT' }))) as T[];
}

function normalize(r: Invoice): Invoice {
  return { ...r, amount: Number(r.amount), gst_rate: Number(r.gst_rate), gst_amount: Number(r.gst_amount), total: Number(r.total) };
}

export async function listInvoices(filter: { status?: InvoiceStatus; organizationId?: string } = {}): Promise<Invoice[]> {
  const where: string[] = [];
  if (filter.status) where.push('i.status = :status');
  if (filter.organizationId) where.push('i.organization_id = :organizationId');
  const rows = await select<Invoice>(
    `SELECT i.*, o.name AS organization_name FROM platform_invoices i JOIN organizations o ON o.id = i.organization_id
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY i.created_at DESC LIMIT 500`,
    filter
  );
  return rows.map(normalize);
}

export async function createInvoice(input: ReturnType<typeof parseInvoiceInput>, createdBy: string): Promise<Invoice> {
  const { gstAmount, total } = invoiceTotals(input.amount, input.gstRate);
  const year = new Date().getFullYear();
  for (let attempt = 0; attempt < 5; attempt++) {
    const [{ n }] = await select<{ n: number }>("SELECT COUNT(*)::int AS n FROM platform_invoices WHERE number LIKE :prefix", { prefix: `MIQ-${year}-%` });
    const number = formatInvoiceNumber(year, n + 1 + attempt);
    try {
      const rows = await select<Invoice>(
        `INSERT INTO platform_invoices (number, organization_id, plan_id, period_start, period_end, amount, gst_rate, gst_amount, total, due_date, notes, created_by)
         VALUES (:number, :organizationId, :planId, :periodStart, :periodEnd, :amount, :gstRate, :gstAmount, :total, :dueDate, :notes, :createdBy) RETURNING *`,
        { ...input, number, gstAmount, total, createdBy }
      );
      return normalize({ ...rows[0], organization_name: '' });
    } catch (error) {
      if (!(error instanceof Error && /unique|duplicate/i.test(error.message))) throw error;
    }
  }
  throw new Error('Could not allocate an invoice number.');
}

export async function findInvoice(id: string): Promise<Invoice | null> {
  const rows = await select<Invoice>('SELECT i.*, o.name AS organization_name FROM platform_invoices i JOIN organizations o ON o.id = i.organization_id WHERE i.id = :id', { id });
  return rows[0] ? normalize(rows[0]) : null;
}

export async function setInvoiceStatus(id: string, status: InvoiceStatus, paymentRef = ''): Promise<void> {
  await select(
    `UPDATE platform_invoices SET status = :status,
       issued_at = CASE WHEN :status = 'issued' THEN NOW() ELSE issued_at END,
       paid_at = CASE WHEN :status = 'paid' THEN NOW() ELSE paid_at END,
       payment_ref = CASE WHEN :status = 'paid' THEN :paymentRef ELSE payment_ref END,
       updated_at = NOW()
     WHERE id = :id RETURNING id`,
    { id, status, paymentRef: paymentRef.slice(0, 120) }
  );
}

/** Pure: money summary for the billing page header. `today` = yyyy-mm-dd. */
export function billingSummary(invoices: Invoice[], today: string) {
  const month = today.slice(0, 7);
  const issued = invoices.filter((i) => i.status === 'issued');
  return {
    outstanding: issued.reduce((n, i) => n + i.total, 0),
    overdueCount: issued.filter((i) => i.due_date && i.due_date < today).length,
    paidThisMonth: invoices.filter((i) => i.status === 'paid' && (i.paid_at || '').slice(0, 7) === month).reduce((n, i) => n + i.total, 0),
    drafts: invoices.filter((i) => i.status === 'draft').length
  };
}
