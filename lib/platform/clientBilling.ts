import { findInvoice, findPayment, listInvoiceLines, listInvoices, listPayments, type Invoice, type Payment } from './billing';
import type { InvoiceKind, InvoiceLine, InvoiceStatus, PaymentMethod } from './invoiceRules';

// An organization's own invoices and receipts (/settings/billing,
// docs/enterprise-saas-audit.md §16). Read-only. The organization id ALWAYS
// comes from the signed-in session (callers pass requestOrgId()), never from
// the request; a record of another organization reads as not found.
//
// What the client sees is what is printed on the invoice or receipt — never
// drafts, rejected payments (their reason is internal), proof file paths, or
// which NANTA staff member recorded or verified a payment.

export interface ClientInvoice {
  id: string;
  number: string;
  kind: InvoiceKind;
  status: Exclude<InvoiceStatus, 'draft'>;
  period_start: string | null;
  period_end: string | null;
  invoice_date: string | null;
  due_date: string | null;
  amount: number;
  discount: number;
  gst_rate: number;
  gst_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  total: number;
  amount_paid: number;
  notes: string;
  seller: Invoice['seller'];
  buyer: Invoice['buyer'];
}

export interface ClientPayment {
  id: string;
  invoice_id: string;
  invoice_number: string;
  amount: number;
  method: PaymentMethod;
  reference: string;
  paid_on: string;
  status: 'pending' | 'verified';
  receipt_number: string | null;
  verified_on: string | null;
}

/** The printable part of an invoice; null for a draft. Pure. */
export function clientInvoice(i: Invoice): ClientInvoice | null {
  if (i.status === 'draft') return null;
  return {
    id: i.id,
    number: i.number,
    kind: i.kind,
    status: i.status,
    period_start: i.period_start,
    period_end: i.period_end,
    invoice_date: i.invoice_date,
    due_date: i.due_date,
    amount: i.amount,
    discount: i.discount,
    gst_rate: i.gst_rate,
    gst_amount: i.gst_amount,
    cgst_amount: i.cgst_amount,
    sgst_amount: i.sgst_amount,
    igst_amount: i.igst_amount,
    total: i.total,
    amount_paid: i.amount_paid,
    notes: i.notes,
    seller: i.seller,
    buyer: i.buyer
  };
}

/** yyyy-mm-dd of a timestamp the driver may hand back as a Date or a string. Pure. */
export function dateOnly(v: unknown): string {
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? String(v).slice(0, 10) : d.toISOString().slice(0, 10);
}

/** A payment as the client may see it; null for a rejected one. Pure. */
export function clientPayment(p: Payment): ClientPayment | null {
  if (p.status !== 'pending' && p.status !== 'verified') return null;
  return {
    id: p.id,
    invoice_id: p.invoice_id,
    invoice_number: p.invoice_number,
    amount: p.amount,
    method: p.method,
    reference: p.reference,
    paid_on: p.paid_on,
    status: p.status,
    receipt_number: p.status === 'verified' ? p.receipt_number : null,
    verified_on: p.status === 'verified' && p.verified_at ? dateOnly(p.verified_at) : null
  };
}

const present = <T,>(x: T | null): x is T => x !== null;

export async function loadClientBilling(orgId: string): Promise<{ invoices: ClientInvoice[]; payments: ClientPayment[] }> {
  const [invoices, payments] = await Promise.all([listInvoices({ organizationId: orgId }), listPayments({ organizationId: orgId })]);
  const shown = invoices.filter((i) => i.organization_id === orgId).map(clientInvoice).filter(present);
  const ids = new Set(shown.map((i) => i.id));
  return { invoices: shown, payments: payments.filter((p) => p.organization_id === orgId && ids.has(p.invoice_id)).map(clientPayment).filter(present) };
}

export async function loadClientInvoice(orgId: string, invoiceId: string): Promise<{ invoice: ClientInvoice; lines: InvoiceLine[]; payments: ClientPayment[] } | null> {
  const raw = await findInvoice(invoiceId);
  if (!raw || raw.organization_id !== orgId) return null;
  const invoice = clientInvoice(raw);
  if (!invoice) return null;
  const [lines, payments] = await Promise.all([listInvoiceLines(invoiceId), listPayments({ invoiceId, organizationId: orgId })]);
  return {
    invoice,
    lines: lines.map((l) => ({ kind: l.kind, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, amount: l.amount, recurring: l.recurring, sourceRef: '' })),
    payments: payments.filter((p) => p.organization_id === orgId).map(clientPayment).filter(present)
  };
}

export async function loadClientReceipt(orgId: string, paymentId: string): Promise<{ payment: ClientPayment; invoice: ClientInvoice } | null> {
  const raw = await findPayment(paymentId);
  if (!raw || raw.organization_id !== orgId || raw.status !== 'verified' || !raw.receipt_number) return null;
  const inv = await findInvoice(raw.invoice_id);
  if (!inv || inv.organization_id !== orgId) return null;
  const payment = clientPayment(raw);
  const invoice = clientInvoice(inv);
  return payment && invoice ? { payment, invoice } : null;
}
