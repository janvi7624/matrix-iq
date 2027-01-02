import { BILL_COMPONENTS, emptyComponentTotals, lineComponent, type BillComponent, type ComponentTotals } from './infraBillingRules';
import type { InvoiceKind, InvoiceStatus, LineKind, PaymentStatus } from './invoiceRules';

// Revenue report (docs/enterprise-saas-audit.md §16). Pure — the store reads
// rows, this decides what they add up to.
//
//   Invoiced   issued / partly paid / paid invoices (never drafts or void),
//              by the month of the invoice date, EXCLUDING GST, split into
//              brief §12's components by line. A discount is spread over the
//              lines in proportion, so components add up to the taxable value.
//   Collected  verified payments, by the month they were verified, excluding
//              GST (payment × taxable ÷ total), split like their invoice.
//   Outstanding  what is still owed on open invoices, INCLUDING GST (it is
//              what the client has to pay), aged by due date.

export interface RevenueInvoice {
  id: string;
  organization_id: string;
  organization_name: string;
  kind: InvoiceKind;
  status: InvoiceStatus;
  invoice_date: string | null;
  created_at: string;
  due_date: string | null;
  /** Taxable value (after discount). */
  amount: number;
  total: number;
  amount_paid: number;
}

export interface RevenueLine {
  invoice_id: string;
  kind: LineKind;
  amount: number;
  sourceRef?: string;
}

export interface RevenuePayment {
  invoice_id: string;
  amount: number;
  status: PaymentStatus;
  verified_at: string | null;
}

/** An invoice without lines (made before lines existed) counts wholly to the component of its kind. */
export const INVOICE_KIND_COMPONENT: Record<InvoiceKind, BillComponent> = {
  subscription: 'base',
  addon: 'premium',
  customization: 'one_time',
  infrastructure: 'infrastructure',
  maintenance: 'maintenance',
  other: 'other'
};

export const AGING_BUCKETS = ['current', 'd1_30', 'd31_60', 'd61_90', 'd90_plus'] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];
export const AGING_LABEL: Record<AgingBucket, string> = {
  current: 'Not yet due',
  d1_30: '1–30 days overdue',
  d31_60: '31–60 days overdue',
  d61_90: '61–90 days overdue',
  d90_plus: 'Over 90 days overdue'
};

export interface RevenueMonth {
  month: string;
  invoiced: ComponentTotals;
  invoicedTotal: number;
  collected: ComponentTotals;
  collectedTotal: number;
}

export interface RevenueOrg {
  orgId: string;
  name: string;
  invoiced: number;
  collected: number;
  outstanding: number;
  overdue: number;
}

export interface RevenueReport {
  months: RevenueMonth[];
  totals: { invoiced: ComponentTotals; invoicedTotal: number; collected: ComponentTotals; collectedTotal: number };
  aging: Record<AgingBucket, number>;
  outstandingTotal: number;
  byOrg: RevenueOrg[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const COUNTED: InvoiceStatus[] = ['issued', 'partially_paid', 'paid'];

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function agingBucket(dueDate: string | null, today: string): AgingBucket {
  if (!dueDate || dueDate >= today) return 'current';
  const late = daysBetween(dueDate, today);
  if (late <= 30) return 'd1_30';
  if (late <= 60) return 'd31_60';
  if (late <= 90) return 'd61_90';
  return 'd90_plus';
}

/** Each component's share of an invoice's taxable value (shares add up to 1). Pure. */
export function componentShares(invoice: Pick<RevenueInvoice, 'kind'>, lines: Pick<RevenueLine, 'kind' | 'amount' | 'sourceRef'>[]): Partial<Record<BillComponent, number>> {
  const subtotal = lines.reduce((n, l) => n + Math.max(0, l.amount), 0);
  if (!(subtotal > 0)) return { [INVOICE_KIND_COMPONENT[invoice.kind] ?? 'other']: 1 };
  const shares: Partial<Record<BillComponent, number>> = {};
  for (const l of lines) {
    const c = lineComponent(l);
    shares[c] = (shares[c] ?? 0) + Math.max(0, l.amount) / subtotal;
  }
  return shares;
}

function addShares(into: ComponentTotals, shares: Partial<Record<BillComponent, number>>, amount: number) {
  for (const c of BILL_COMPONENTS) {
    const s = shares[c];
    if (s) into[c] = round2(into[c] + amount * s);
  }
}

const sum = (t: ComponentTotals) => round2(BILL_COMPONENTS.reduce((n, c) => n + t[c], 0));

/**
 * The revenue report for `months` (yyyy-mm, any order; shown oldest first).
 * `today` = yyyy-mm-dd, for aging. Pure.
 */
export function revenueReport(input: { invoices: RevenueInvoice[]; lines: RevenueLine[]; payments: RevenuePayment[]; months: string[]; today: string }): RevenueReport {
  const months = [...new Set(input.months)].sort();
  const byMonth = new Map<string, RevenueMonth>(months.map((m) => [m, { month: m, invoiced: emptyComponentTotals(), invoicedTotal: 0, collected: emptyComponentTotals(), collectedTotal: 0 }]));
  const linesOf = new Map<string, RevenueLine[]>();
  for (const l of input.lines) linesOf.set(l.invoice_id, [...(linesOf.get(l.invoice_id) ?? []), l]);

  const counted = new Map(input.invoices.filter((i) => COUNTED.includes(i.status)).map((i) => [i.id, i]));
  const shares = new Map([...counted.values()].map((i) => [i.id, componentShares(i, linesOf.get(i.id) ?? [])]));
  const totals = { invoiced: emptyComponentTotals(), collected: emptyComponentTotals() };
  const orgs = new Map<string, RevenueOrg>();
  const org = (i: RevenueInvoice) => {
    let o = orgs.get(i.organization_id);
    if (!o) orgs.set(i.organization_id, (o = { orgId: i.organization_id, name: i.organization_name, invoiced: 0, collected: 0, outstanding: 0, overdue: 0 }));
    return o;
  };

  for (const i of counted.values()) {
    const m = byMonth.get((i.invoice_date || i.created_at || '').slice(0, 7));
    if (!m) continue;
    addShares(m.invoiced, shares.get(i.id)!, i.amount);
    addShares(totals.invoiced, shares.get(i.id)!, i.amount);
    const o = org(i);
    o.invoiced = round2(o.invoiced + i.amount);
  }

  for (const p of input.payments) {
    if (p.status !== 'verified' || !p.verified_at) continue;
    const i = counted.get(p.invoice_id);
    const m = byMonth.get(p.verified_at.slice(0, 7));
    if (!i || !m || !(i.total > 0)) continue;
    const exGst = round2((p.amount * i.amount) / i.total);
    addShares(m.collected, shares.get(i.id)!, exGst);
    addShares(totals.collected, shares.get(i.id)!, exGst);
    const o = org(i);
    o.collected = round2(o.collected + exGst);
  }

  const aging: Record<AgingBucket, number> = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 };
  for (const i of counted.values()) {
    if (i.status === 'paid') continue;
    const due = round2(Math.max(0, i.total - i.amount_paid));
    if (!(due > 0)) continue;
    const bucket = agingBucket(i.due_date, input.today);
    aging[bucket] = round2(aging[bucket] + due);
    const o = org(i);
    o.outstanding = round2(o.outstanding + due);
    if (bucket !== 'current') o.overdue = round2(o.overdue + due);
  }

  for (const m of byMonth.values()) {
    m.invoicedTotal = sum(m.invoiced);
    m.collectedTotal = sum(m.collected);
  }
  return {
    months: [...byMonth.values()],
    totals: { invoiced: totals.invoiced, invoicedTotal: sum(totals.invoiced), collected: totals.collected, collectedTotal: sum(totals.collected) },
    aging,
    outstandingTotal: round2(AGING_BUCKETS.reduce((n, b) => n + aging[b], 0)),
    byOrg: [...orgs.values()].sort((a, b) => b.outstanding - a.outstanding || b.invoiced - a.invoiced || a.name.localeCompare(b.name))
  };
}

/** The `count` months ending with `month` (yyyy-mm), oldest first. Pure. */
export function monthsEnding(month: string, count: number): string[] {
  const [y, m] = month.split('-').map(Number);
  const out: string[] = [];
  for (let k = count - 1; k >= 0; k--) {
    const d = new Date(Date.UTC(y, m - 1 - k, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}
