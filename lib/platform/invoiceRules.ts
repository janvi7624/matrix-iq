import { addOnModuleKey, MODULE_ADDON_PREFIX, type OrgBill } from './pricingShared';
import { splitGst, type GstSplit } from './gst';
import { cycleCharges, fromPaise, toPaise, type BillingCycle } from './subscriptionPricing';

// Invoice rules (docs/enterprise-saas-audit.md §5.2) — pure, safe in client
// and server code. The store (lib/platform/billing.ts) persists what these
// functions decide.
//
// The commercial rule the brief insists on — a one-time customization fee is
// charged ONCE — is kept three ways:
//   1. subscriptionLines() builds a subscription invoice only from recurring
//      sources (plan, extra employees, add-ons, priced module grants, agreed
//      recurring customization fees). It never reads a one-time fee.
//   2. Lines of kind 'customization' / 'milestone' are one-time by
//      definition: normalizeLine() forces recurring=false.
//   3. The database refuses a recurring one-time line (CHECK
//      platform_invoice_lines_one_time_check).
// The installation of a new organization is charged once too: it is added to
// its next subscription invoice as a line of its own, unless a live invoice
// already carries that line (lib/platform/installationCharge.ts).

export const INVOICE_KINDS = ['subscription', 'addon', 'customization', 'infrastructure', 'maintenance', 'other'] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];
export const INVOICE_KIND_LABEL: Record<InvoiceKind, string> = {
  subscription: 'Subscription',
  addon: 'Add-on',
  customization: 'Customization',
  infrastructure: 'Infrastructure',
  maintenance: 'Maintenance',
  other: 'Other'
};

export const LINE_KINDS = ['plan', 'extra_employees', 'addon', 'module', 'custom_module', 'customization', 'milestone', 'maintenance', 'infrastructure', 'other'] as const;
export type LineKind = (typeof LINE_KINDS)[number];
/** Charged once, never repeated. */
export const ONE_TIME_LINE_KINDS: readonly LineKind[] = ['customization', 'milestone'];

/** `sourceRef` of an installation line; what shows that it has been charged. */
export const installationRef = (hosting: string) => `installation:${hosting}`;
export const isInstallationLine = (line: { sourceRef?: string | null }) => !!line.sourceRef?.startsWith(installationRef(''));

export type InvoiceStatus = 'draft' | 'issued' | 'partially_paid' | 'paid' | 'void';
export const INVOICE_STATUSES: InvoiceStatus[] = ['draft', 'issued', 'partially_paid', 'paid', 'void'];
export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  draft: 'Draft',
  issued: 'Issued',
  partially_paid: 'Partly paid',
  paid: 'Paid',
  void: 'Void'
};

export interface InvoiceLineInput {
  kind: LineKind;
  description: string;
  quantity: number;
  unitPrice: number;
  recurring: boolean;
  sourceRef: string;
}

export interface InvoiceLine extends InvoiceLineInput {
  amount: number;
}

const paise = (n: number) => Math.round(n * 100) / 100;

/** Amount = quantity × unit price, to the paisa; one-time kinds never recur. Pure. */
export function normalizeLine(line: InvoiceLineInput): InvoiceLine {
  const quantity = paise(line.quantity);
  const unitPrice = paise(line.unitPrice);
  return {
    ...line,
    description: line.description.trim().slice(0, 500),
    quantity,
    unitPrice,
    amount: paise(quantity * unitPrice),
    recurring: ONE_TIME_LINE_KINDS.includes(line.kind) ? false : line.recurring,
    sourceRef: line.sourceRef.slice(0, 120)
  };
}

export interface InvoiceTotals extends GstSplit {
  subtotal: number;
  discount: number;
}

/** Subtotal − discount = taxable; then the GST split. Pure. */
export function computeInvoiceTotals(lines: InvoiceLine[], discount: number, gstRate: number, sellerStateCode: string, buyerStateCode: string): InvoiceTotals {
  const subtotal = paise(lines.reduce((n, l) => n + l.amount, 0));
  const d = paise(Math.min(Math.max(0, discount), subtotal));
  return { subtotal, discount: d, ...splitGst(subtotal - d, gstRate, sellerStateCode, buyerStateCode) };
}

/* ----------------------------- subscription ----------------------------- */

/** A priced, live module grant (organization_module_entitlements, source assigned / custom). */
export interface PricedGrant {
  moduleKey: string;
  moduleName: string;
  priceMonthly: number;
  source: string;
}

/**
 * A module the plan includes but the Platform turned OFF for this
 * organization (a live restriction): credited at its Module Master price,
 * decided Dec 2026 — turning a plan module off really lowers the bill.
 */
export interface ModuleCredit {
  moduleKey: string;
  moduleName: string;
  priceMonthly: number;
}

/** Credit lines for plan modules turned off, never more in total than the plan price. Pure. */
export function moduleCreditLines(credits: readonly ModuleCredit[], planPrice: number): InvoiceLineInput[] {
  let room = Math.max(0, planPrice);
  const out: InvoiceLineInput[] = [];
  for (const c of credits) {
    const amount = Math.min(Math.max(0, c.priceMonthly), room);
    if (!(amount > 0)) continue;
    room -= amount;
    out.push({ kind: 'module', description: `Module turned off: ${c.moduleName}`, quantity: 1, unitPrice: -amount, recurring: true, sourceRef: `module-off:${c.moduleKey}` });
  }
  return out;
}

/** A customization with an explicitly agreed recurring fee. */
export interface RecurringCustomizationFee {
  requestId: string;
  number: string;
  title: string;
  status: string;
  recurringFee: number;
  maintenanceFee: number;
  moduleKey: string | null;
}

/** Customizations whose recurring fees are billable: delivered, by agreement. */
export const RECURRING_FEE_STATUSES = ['DEPLOYED', 'COMPLETED'] as const;

/**
 * The lines of one month's subscription invoice. Only recurring sources go
 * in; a customization contributes its agreed recurring and maintenance fees
 * (both 0 unless explicitly set) and NEVER its one-time fee. A module is
 * never charged twice: a priced module grant is skipped when a customization
 * already bills that module's recurring fee, or when the module is already
 * billed as an add-on (docs/enterprise-saas-audit.md §21). An add-on listed in
 * `notBilled`, or a grant listed in `notBilledGrants` (a module the
 * organization can't use right now, §23), is left out. Pure.
 */
export function subscriptionLines(input: {
  planName: string;
  bill: OrgBill;
  addOnNames: ReadonlyMap<string, string>;
  grants: PricedGrant[];
  customizations: RecurringCustomizationFee[];
  /** Add-on keys not to bill this month, with why (see notBilledModuleAddOns). */
  notBilled?: ReadonlyMap<string, string>;
  /** Module keys whose priced grants are not billed this month (see notBilledGrants). */
  notBilledGrants?: ReadonlyMap<string, string>;
  /** Plan modules turned off (credited). */
  moduleCredits?: readonly ModuleCredit[];
}): InvoiceLine[] {
  const lines: InvoiceLineInput[] = [];
  const { bill } = input;
  if (!bill.quoted && (bill.planPrice ?? 0) > 0) {
    lines.push({ kind: 'plan', description: 'MatrixIQ subscription', quantity: 1, unitPrice: bill.planPrice ?? 0, recurring: true, sourceRef: 'plan' });
  }
  if (!bill.quoted && bill.extraEmployees > 0 && bill.extraEmployeePrice > 0) {
    lines.push({ kind: 'extra_employees', description: 'Users above the agreed number', quantity: bill.extraEmployees, unitPrice: bill.extraEmployeePrice, recurring: true, sourceRef: 'extra-employees' });
  }
  const billedAsAddOn = new Set<string>();
  for (const a of bill.addOns) {
    // The amount after the employee multiplier (tiered) or × employees (per employee).
    const amount = a.amount ?? a.priceMonthly;
    if (!(amount > 0) || input.notBilled?.has(a.key)) continue;
    const moduleKey = addOnModuleKey(a.key);
    if (moduleKey) billedAsAddOn.add(moduleKey);
    const how =
      a.scaling === 'tiered' && a.multiplier !== 1 ? ` (₹${a.priceMonthly.toLocaleString('en-IN')} × ${a.multiplier})` : a.scaling === 'perEmployee' ? ' (per employee)' : '';
    lines.push({ kind: 'addon', description: `Add-on: ${input.addOnNames.get(a.key) || a.key}${how}`, quantity: 1, unitPrice: amount, recurring: true, sourceRef: `addon:${a.key}` });
  }
  const billedByCustomization = new Set<string>();
  for (const c of input.customizations) {
    if (!(RECURRING_FEE_STATUSES as readonly string[]).includes(c.status)) continue;
    if (c.recurringFee > 0) {
      lines.push({ kind: 'custom_module', description: `${c.title} (${c.number}) — module subscription`, quantity: 1, unitPrice: c.recurringFee, recurring: true, sourceRef: `customization:${c.requestId}:recurring` });
      if (c.moduleKey) billedByCustomization.add(c.moduleKey);
    }
    if (c.maintenanceFee > 0) {
      lines.push({ kind: 'maintenance', description: `${c.title} (${c.number}) — maintenance`, quantity: 1, unitPrice: c.maintenanceFee, recurring: true, sourceRef: `customization:${c.requestId}:maintenance` });
    }
  }
  for (const g of input.grants) {
    if (!(g.priceMonthly > 0) || billedByCustomization.has(g.moduleKey) || billedAsAddOn.has(g.moduleKey) || input.notBilledGrants?.has(g.moduleKey)) continue;
    lines.push({ kind: 'module', description: `Module: ${g.moduleName}`, quantity: 1, unitPrice: g.priceMonthly, recurring: true, sourceRef: `module:${g.moduleKey}` });
  }
  if (!bill.quoted && input.moduleCredits?.length) lines.push(...moduleCreditLines(input.moduleCredits, bill.planPrice ?? 0));
  return lines.map(normalizeLine);
}

/**
 * A month's subscription lines over the organization's billing cycle. Monthly:
 * as they are, less the negotiated discount. Yearly: every line × 12 months,
 * and the discount = the negotiated discount × 12 + the annual discount on
 * what remains — worked out by cycleCharges, the rule every quote uses, so a
 * quoted yearly price and the invoice agree. GST is applied by the invoice,
 * once, after the discount. Pure.
 */
export function cycleInvoice(
  lines: InvoiceLine[],
  monthlyDiscount: number,
  cycle: BillingCycle,
  annualDiscountPct: number
): { lines: InvoiceLine[]; discount: number; months: number; note: string } {
  const grossPaise = lines.reduce((n, l) => n + toPaise(l.amount), 0);
  const monthlyDiscountPaise = Math.min(grossPaise, Math.max(0, toPaise(monthlyDiscount)));
  const c = cycleCharges(grossPaise - monthlyDiscountPaise, cycle, annualDiscountPct);
  if (c.months === 1) return { lines, discount: fromPaise(monthlyDiscountPaise), months: 1, note: '' };
  const yearly = lines.map((l) => normalizeLine({ ...l, description: `${l.description} — 12 months`, quantity: l.quantity * 12 }));
  const discount = fromPaise(monthlyDiscountPaise * 12 + c.annualDiscountPaise);
  const note = c.annualDiscountPaise > 0 ? `Yearly billing: ${annualDiscountPct}% annual discount (₹${fromPaise(c.annualDiscountPaise).toLocaleString('en-IN')}) included in the discount.` : 'Yearly billing.';
  return { lines: yearly, discount, months: 12, note };
}

/**
 * The Module Master add-ons ('module:<key>') an organization holds but can't
 * use right now, so must not pay for: the module is archived or a draft,
 * restricted for this organization, missing a module it depends on, or gone
 * from the Module Master. `entitlements` is the organization's resolved
 * modules. Built-in feature and other add-ons are not affected. Pure.
 */
export function notBilledModuleAddOns(
  addOns: readonly { key: string }[],
  entitlements: ReadonlyMap<string, ResolvedForBilling>
): Map<string, string> {
  const out = new Map<string, string>();
  for (const a of addOns) {
    if (!a.key.startsWith(MODULE_ADDON_PREFIX)) continue;
    const reason = unusableReason(addOnModuleKey(a.key), entitlements);
    if (reason) out.set(a.key, reason);
  }
  return out;
}

/** What billing needs from an organization's resolved module. */
export type ResolvedForBilling = { entitled: boolean; blockedBy: string | null };

const UNUSABLE: Record<string, string> = {
  'not-live': 'the module is not active in the Module Master',
  restricted: 'the module is restricted for this organization',
  'not-owner': 'the module is built for another organization',
  dependency: 'the module needs a module this organization does not have'
};

/** Why the organization can't use this module right now, or null when it can. Pure. */
function unusableReason(moduleKey: string | null, entitlements: ReadonlyMap<string, ResolvedForBilling>): string | null {
  const r = moduleKey ? entitlements.get(moduleKey) : undefined;
  if (!r) return 'the module is no longer in the Module Master';
  if (!r.entitled) return UNUSABLE[r.blockedBy ?? ''] ?? 'the organization can’t use the module';
  return null;
}

/**
 * The priced module grants not to bill this month, by module key, with why:
 * the same rule as Module Master add-ons (docs/enterprise-saas-audit.md §23).
 * A grant is charged only while the organization can use the module: not when
 * it is restricted, archived or a draft, built for another organization,
 * missing a dependency, or gone from the Module Master. Pure.
 */
export function notBilledGrants(grants: readonly Pick<PricedGrant, 'moduleKey'>[], entitlements: ReadonlyMap<string, ResolvedForBilling>): Map<string, string> {
  const out = new Map<string, string>();
  for (const g of grants) {
    const reason = unusableReason(g.moduleKey, entitlements);
    if (reason) out.set(g.moduleKey, reason);
  }
  return out;
}

/** First and last day of a yyyy-mm month. Pure. */
export function monthPeriod(month: string): { start: string; end: string } {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new InvoiceInputError('Month must be yyyy-mm.');
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${month}-01`, end: `${month}-${String(last).padStart(2, '0')}` };
}

/* ------------------------------- status ------------------------------- */

/** May an invoice move from one status to another by hand? Payments move issued → partly paid → paid. Pure. */
export function canTransition(from: InvoiceStatus, to: InvoiceStatus): boolean {
  if (from === to) return false;
  if (from === 'draft') return to === 'issued' || to === 'void';
  if (from === 'issued') return to === 'paid' || to === 'void';
  // Money has been received: voiding would hide it. Refund outside, then record.
  if (from === 'partially_paid') return to === 'paid';
  return false; // paid and void are final
}

/** The status an issued invoice has after verified payments. Pure. */
export function statusAfterPayments(status: InvoiceStatus, total: number, verifiedPaid: number): InvoiceStatus {
  if (status === 'draft' || status === 'void') return status;
  if (verifiedPaid + 0.005 >= total) return 'paid';
  if (verifiedPaid > 0) return 'partially_paid';
  return 'issued';
}

/* ------------------------------- payments ------------------------------- */

export const PAYMENT_METHODS = ['bank', 'upi', 'cheque', 'cash', 'other'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  bank: 'Bank transfer (NEFT / RTGS / IMPS)',
  upi: 'UPI',
  cheque: 'Cheque',
  cash: 'Cash',
  other: 'Other'
};
export const PAYMENT_REFERENCE_LABEL: Record<PaymentMethod, string> = {
  bank: 'UTR number',
  upi: 'UPI transaction ID',
  cheque: 'Cheque number and bank',
  cash: 'Receipt / note',
  other: 'Reference'
};
export type PaymentStatus = 'pending' | 'verified' | 'rejected';

export class InvoiceInputError extends Error {}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface PaymentInput {
  amount: number;
  method: PaymentMethod;
  reference: string;
  paidOn: string;
  notes: string;
}

/**
 * Validates a payment against what is still owed (`balance` = total − verified
 * − pending). A UTR / UPI / cheque reference is required for those methods. Pure.
 */
export function parsePaymentInput(raw: Record<string, unknown>, balance: number, today: string): PaymentInput {
  const s = (k: string, max: number) => (typeof raw[k] === 'string' ? (raw[k] as string).trim().slice(0, max) : '');
  const method = s('method', 10) as PaymentMethod;
  if (!PAYMENT_METHODS.includes(method)) throw new InvoiceInputError('Pick how it was paid.');
  const amount = paise(Number(raw.amount));
  if (!Number.isFinite(amount) || amount <= 0) throw new InvoiceInputError('Amount must be more than 0.');
  if (amount > paise(balance) + 0.005) throw new InvoiceInputError(`Amount is more than the ₹${paise(balance).toFixed(2)} still due.`);
  const reference = s('reference', 120);
  if ((method === 'bank' || method === 'upi' || method === 'cheque') && !reference) throw new InvoiceInputError(`${PAYMENT_REFERENCE_LABEL[method]} is required.`);
  const paidOn = s('paidOn', 10);
  if (!DATE_RE.test(paidOn) || paidOn > today) throw new InvoiceInputError('Payment date is not valid.');
  return { amount, method, reference, paidOn, notes: s('notes', 1000) };
}

/** Pure: "MIQ-2026-0007" for invoices, "RCPT-2026-0007" for receipts. */
export function formatDocumentNumber(prefix: string, year: number, seq: number): string {
  return `${prefix}-${year}-${String(seq).padStart(4, '0')}`;
}

/* ----------------------------- manual invoice ----------------------------- */

export interface ManualInvoiceInput {
  organizationId: string;
  kind: InvoiceKind;
  periodStart: string | null;
  periodEnd: string | null;
  dueDate: string | null;
  gstRate: number;
  discount: number;
  planId: string | null;
  notes: string;
  lines: InvoiceLine[];
}

/**
 * The "New invoice" form. Accepts `lines`, or the older single `amount` (kept
 * so existing callers work). A subscription invoice needs a period; any
 * other kind may omit it. Pure.
 */
export function parseManualInvoiceInput(raw: Record<string, unknown>, defaultGstRate = 18): ManualInvoiceInput {
  const s = (k: string, max = 255) => (typeof raw[k] === 'string' ? (raw[k] as string).trim().slice(0, max) : '');
  const organizationId = s('organizationId');
  if (!/^[0-9a-f-]{36}$/i.test(organizationId)) throw new InvoiceInputError('Pick an organization.');
  const kind = (s('kind') || 'subscription') as InvoiceKind;
  if (!INVOICE_KINDS.includes(kind)) throw new InvoiceInputError('Invoice type is not valid.');
  if (kind === 'customization') throw new InvoiceInputError('Customization invoices are created from the customization request.');
  const periodStart = s('periodStart') || null;
  const periodEnd = s('periodEnd') || null;
  if (kind === 'subscription' && (!periodStart || !periodEnd)) throw new InvoiceInputError('A subscription invoice needs its billing period.');
  if ((periodStart && !DATE_RE.test(periodStart)) || (periodEnd && !DATE_RE.test(periodEnd)) || (!!periodStart !== !!periodEnd) || (periodStart && periodEnd && periodEnd < periodStart)) {
    throw new InvoiceInputError('Billing period dates are not valid.');
  }
  const dueDate = s('dueDate') || null;
  if (dueDate && !DATE_RE.test(dueDate)) throw new InvoiceInputError('Due date is not valid.');
  const gstRate = raw.gstRate === undefined || raw.gstRate === '' ? defaultGstRate : Number(raw.gstRate);
  if (!Number.isFinite(gstRate) || gstRate < 0 || gstRate > 28) throw new InvoiceInputError('GST rate: 0–28%.');
  const discount = raw.discount === undefined || raw.discount === '' ? 0 : Number(raw.discount);
  if (!Number.isFinite(discount) || discount < 0) throw new InvoiceInputError('Discount cannot be negative.');

  const lineKindFor: Record<InvoiceKind, LineKind> = {
    subscription: 'plan', addon: 'addon', customization: 'customization', infrastructure: 'infrastructure', maintenance: 'maintenance', other: 'other'
  };
  const rawLines = Array.isArray(raw.lines) ? raw.lines : raw.amount !== undefined ? [{ description: s('notes', 500) || 'Services', quantity: 1, unitPrice: raw.amount }] : [];
  const lines = rawLines.slice(0, 50).map((value, i) => {
    const l = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
    const description = typeof l.description === 'string' ? l.description.trim() : '';
    const quantity = l.quantity === undefined || l.quantity === '' ? 1 : Number(l.quantity);
    const unitPrice = Number(l.unitPrice);
    const lk = (typeof l.kind === 'string' && (LINE_KINDS as readonly string[]).includes(l.kind) ? l.kind : lineKindFor[kind]) as LineKind;
    if (ONE_TIME_LINE_KINDS.includes(lk)) throw new InvoiceInputError('One-time customization lines come from the customization request.');
    if (!description) throw new InvoiceInputError(`Line ${i + 1}: describe it.`);
    if (!Number.isFinite(quantity) || quantity <= 0) throw new InvoiceInputError(`Line ${i + 1}: quantity must be more than 0.`);
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) throw new InvoiceInputError(`Line ${i + 1}: price must be more than 0.`);
    return normalizeLine({ kind: lk, description, quantity, unitPrice, recurring: kind === 'subscription' || kind === 'maintenance' || kind === 'addon', sourceRef: 'manual' });
  });
  if (!lines.length) throw new InvoiceInputError('Add at least one line.');
  const subtotal = lines.reduce((n, l) => n + l.amount, 0);
  if (discount > subtotal) throw new InvoiceInputError('Discount is more than the invoice.');
  return { organizationId, kind, periodStart, periodEnd, dueDate, gstRate, discount: paise(discount), planId: s('planId', 40) || null, notes: s('notes', 1000), lines };
}

/** Money summary for the billing page header. `today` = yyyy-mm-dd. Pure. */
export function billingOverview(
  invoices: { status: InvoiceStatus; total: number; amount_paid: number; due_date: string | null }[],
  payments: { status: PaymentStatus; amount: number; verified_at: string | null }[],
  today: string
) {
  const month = today.slice(0, 7);
  const open = invoices.filter((i) => i.status === 'issued' || i.status === 'partially_paid');
  return {
    outstanding: paise(open.reduce((n, i) => n + i.total - i.amount_paid, 0)),
    overdueCount: open.filter((i) => i.due_date && i.due_date < today).length,
    paidThisMonth: paise(payments.filter((p) => p.status === 'verified' && (p.verified_at || '').slice(0, 7) === month).reduce((n, p) => n + p.amount, 0)),
    drafts: invoices.filter((i) => i.status === 'draft').length,
    toVerify: payments.filter((p) => p.status === 'pending').length
  };
}
