import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../db';
import { runUnscoped } from '../tenant/context';
import { putPlatformFile } from '../fileStorage';
import { buyerParty, DEFAULT_GST_SETTINGS, GST_SETTINGS_KEY, mergeGstSettings, sellerParty, type GstSettings, type InvoiceParty } from './gst';
import {
  canTransition,
  computeInvoiceTotals,
  cycleInvoice,
  formatDocumentNumber,
  INVOICE_STATUSES,
  InvoiceInputError,
  monthPeriod,
  normalizeLine,
  notBilledGrants,
  notBilledModuleAddOns,
  statusAfterPayments,
  subscriptionLines,
  type InvoiceKind,
  type InvoiceLine,
  type InvoiceStatus,
  type ManualInvoiceInput,
  type PaymentInput,
  type PaymentMethod,
  type PaymentStatus,
  type PricedGrant,
  type ModuleCredit,
  type RecurringCustomizationFee
} from './invoiceRules';
import { readOrgBilling, orgMonthlyBill, CUSTOM_PLAN_ID, MODULE_ADDON_PREFIX } from './pricingShared';
import { getPlatformPlan } from './planStore';
import { getAddOns, getPricingRules } from './pricing';
import type { BillingCycle } from './subscriptionPricing';
import { listModules, listOrgOverrides, resolveOrgEntitlements } from './entitlementStore';
import { overrideIsLive } from '../entitlementRules';
import { infrastructureCharges, type InfraBilling, type InfraCharges } from './infraBillingRules';
import { getInfraBilling, infraUsageFor } from './infraBilling';
import { dueInstallation, keepIfDue } from './installationCharge';
import { extendServiceForPaidInvoice } from './servicePeriod';

// Billing (docs/enterprise-saas-audit.md §5.2; tables from migrations
// 20261207130000 and 20261218100000). Control plane: raw SQL, unscoped,
// every row names its organization.
//
//   invoices  kinds subscription / add-on / customization / infrastructure /
//             maintenance / other, made of lines; GST split CGST+SGST or
//             IGST from the seller and buyer state; seller and buyer
//             snapshotted on the invoice.
//   payments  offline (bank / UPI / cheque / cash), recorded with an
//             optional proof, then verified by a second person (an owner may
//             verify their own); a verified payment gets a receipt number
//             and moves the invoice to partly paid / paid.
//
// A payment that never arrives removes no module and touches no data. A paid
// subscription invoice moves the organization's service end date to the end of
// its period (extendServiceForPaidInvoice); when that date passes, service
// stops after 7 days (lib/platform/serviceLifecycle.ts).

export { canTransition, INVOICE_STATUSES, InvoiceInputError };
export type { InvoiceStatus };

export interface Invoice {
  id: string;
  number: string;
  organization_id: string;
  organization_name: string;
  kind: InvoiceKind;
  customization_id: string | null;
  plan_id: string | null;
  period_start: string | null;
  period_end: string | null;
  invoice_date: string | null;
  /** Taxable amount (after discount). */
  amount: number;
  discount: number;
  gst_rate: number;
  gst_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  total: number;
  amount_paid: number;
  status: InvoiceStatus;
  due_date: string | null;
  issued_at: string | null;
  paid_at: string | null;
  payment_ref: string;
  notes: string;
  seller: Partial<InvoiceParty & { sac: string; paymentInstructions: string }>;
  buyer: Partial<InvoiceParty>;
  created_by: string;
  created_at: string;
}

export interface StoredInvoiceLine extends InvoiceLine {
  id: string;
}

export interface Payment {
  id: string;
  invoice_id: string;
  invoice_number: string;
  organization_id: string;
  organization_name: string;
  amount: number;
  method: PaymentMethod;
  reference: string;
  paid_on: string;
  proof: { pathname: string; name: string; size: number; contentType: string } | null;
  status: PaymentStatus;
  notes: string;
  receipt_number: string | null;
  recorded_by: string;
  recorded_at: string;
  verified_by: string | null;
  verified_at: string | null;
  rejected_reason: string;
}

/* ------------------------------ legacy helpers ------------------------------ */
// Kept for existing callers and tests: one amount, no lines.

/** Pure: GST and total, to the paisa. */
export function invoiceTotals(amount: number, gstRate: number): { gstAmount: number; total: number } {
  const gstAmount = Math.round(amount * gstRate) / 100;
  return { gstAmount, total: Math.round((amount + gstAmount) * 100) / 100 };
}

/** Pure: "MIQ-2026-0007". */
export function formatInvoiceNumber(year: number, seq: number): string {
  return formatDocumentNumber('MIQ', year, seq);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The original single-amount form. Pure. */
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

/** Pure: the original header summary (see billingOverview in invoiceRules for the current one). */
export function billingSummary(invoices: Pick<Invoice, 'status' | 'total' | 'due_date' | 'paid_at'>[], today: string) {
  const month = today.slice(0, 7);
  const issued = invoices.filter((i) => i.status === 'issued');
  return {
    outstanding: issued.reduce((n, i) => n + i.total, 0),
    overdueCount: issued.filter((i) => i.due_date && i.due_date < today).length,
    paidThisMonth: invoices.filter((i) => i.status === 'paid' && (i.paid_at || '').slice(0, 7) === month).reduce((n, i) => n + i.total, 0),
    drafts: invoices.filter((i) => i.status === 'draft').length
  };
}

/* ---------------------------------- SQL ---------------------------------- */

async function select<T>(sql: string, replacements: Record<string, unknown> = {}, transaction?: Transaction): Promise<T[]> {
  return (await runUnscoped(() => sequelize.query(sql, { replacements, type: QueryTypes.SELECT, transaction }))) as T[];
}

function inTransaction<T>(fn: (t: Transaction) => Promise<T>): Promise<T> {
  return runUnscoped(() => sequelize.transaction(fn));
}

const num = (v: unknown) => Number(v) || 0;

function normalizeInvoice(r: Invoice): Invoice {
  return {
    ...r,
    amount: num(r.amount),
    discount: num(r.discount),
    gst_rate: num(r.gst_rate),
    gst_amount: num(r.gst_amount),
    cgst_amount: num(r.cgst_amount),
    sgst_amount: num(r.sgst_amount),
    igst_amount: num(r.igst_amount),
    total: num(r.total),
    amount_paid: num(r.amount_paid),
    seller: r.seller ?? {},
    buyer: r.buyer ?? {}
  };
}

function normalizePayment(r: Payment): Payment {
  return { ...r, amount: num(r.amount) };
}

function todayIst(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/** Next number for a yearly series ("MIQ-2026-…", "RCPT-2026-…"), inside the caller's transaction. */
async function nextNumber(t: Transaction, table: 'platform_invoices' | 'platform_payments' | 'customization_requests' | 'platform_quotations', column: string, prefix: string): Promise<string> {
  const year = Number(todayIst().slice(0, 4));
  // Serialises allocation for this series; released at commit.
  await select('SELECT pg_advisory_xact_lock(hashtext(:k))', { k: `${table}:${prefix}:${year}` }, t);
  const [{ n }] = await select<{ n: number }>(
    `SELECT COALESCE(MAX(CAST(substring(${column} from '[0-9]+$') AS int)), 0)::int AS n FROM ${table} WHERE ${column} LIKE :like`,
    { like: `${prefix}-${year}-%` },
    t
  );
  return formatDocumentNumber(prefix, year, n + 1);
}

export { nextNumber as allocateDocumentNumber };

/* ------------------------------- GST settings ------------------------------- */

export async function getGstSettings(): Promise<GstSettings & { updatedAt: string | null; updatedBy: string | null }> {
  try {
    const rows = await select<{ value: unknown; updated_at: string | null; updated_by: string | null }>(
      'SELECT value, updated_at, updated_by FROM platform_settings WHERE key = :key',
      { key: GST_SETTINGS_KEY }
    );
    return { ...mergeGstSettings(rows[0]?.value), updatedAt: rows[0]?.updated_at ?? null, updatedBy: rows[0]?.updated_by ?? null };
  } catch {
    return { ...DEFAULT_GST_SETTINGS, updatedAt: null, updatedBy: null };
  }
}

export async function saveGstSettings(settings: GstSettings, by: string): Promise<void> {
  await select(
    `INSERT INTO platform_settings (key, value, updated_at, updated_by)
     VALUES (:key, CAST(:value AS jsonb), NOW(), :by)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW(), updated_by = EXCLUDED.updated_by
     RETURNING key`,
    { key: GST_SETTINGS_KEY, value: JSON.stringify(settings), by: by.slice(0, 255) }
  );
}

/* --------------------------------- invoices --------------------------------- */

interface OrgForInvoice {
  id: string;
  name: string;
  legal_name: string | null;
  status: string;
  profile: Record<string, unknown> | null;
  user_count: number;
}

async function loadOrg(orgId: string, t?: Transaction): Promise<OrgForInvoice | null> {
  const rows = await select<OrgForInvoice>(
    `SELECT o.id, o.name, o.legal_name, o.status, o.profile,
       (SELECT COUNT(*)::int FROM users u WHERE u.organization_id = o.id AND u."deletedAt" IS NULL AND u.status <> 'inactive') AS user_count
     FROM organizations o WHERE o.id = :orgId`,
    { orgId },
    t
  );
  return rows[0] ?? null;
}

export interface NewInvoice {
  organizationId: string;
  kind: InvoiceKind;
  customizationId?: string | null;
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
 * Writes an invoice and its lines (a draft). Seller and buyer are
 * snapshotted now. Pass `t` to make it part of a larger change.
 */
export async function insertInvoice(input: NewInvoice, createdBy: string, t?: Transaction): Promise<Invoice> {
  const run = async (tx: Transaction) => {
    const org = await loadOrg(input.organizationId, tx);
    if (!org) throw new InvoiceInputError('Organization not found.');
    const gst = await getGstSettings();
    const seller = { ...sellerParty(gst), paymentInstructions: gst.paymentInstructions };
    const buyer = buyerParty(org);
    const lines = input.lines.map(normalizeLine);
    if (!lines.length) throw new InvoiceInputError('Add at least one line.');
    // Not GST-registered: no tax on the invoice.
    const rate = gst.sellerGstin ? input.gstRate : 0;
    const totals = computeInvoiceTotals(lines, input.discount, rate, seller.stateCode, buyer.stateCode);
    const number = await nextNumber(tx, 'platform_invoices', 'number', 'MIQ');
    const [row] = await select<Invoice>(
      `INSERT INTO platform_invoices (number, organization_id, kind, customization_id, plan_id, period_start, period_end, amount, discount,
         gst_rate, gst_amount, cgst_amount, sgst_amount, igst_amount, total, due_date, notes, seller, buyer, created_by)
       VALUES (:number, :organizationId, :kind, :customizationId, :planId, :periodStart, :periodEnd, :amount, :discount,
         :gstRate, :gst, :cgst, :sgst, :igst, :total, :dueDate, :notes, CAST(:seller AS jsonb), CAST(:buyer AS jsonb), :createdBy)
       RETURNING *`,
      {
        number,
        organizationId: input.organizationId,
        kind: input.kind,
        customizationId: input.customizationId ?? null,
        planId: input.planId,
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
        amount: totals.taxable,
        discount: totals.discount,
        gstRate: totals.rate,
        gst: totals.gst,
        cgst: totals.cgst,
        sgst: totals.sgst,
        igst: totals.igst,
        total: totals.total,
        dueDate: input.dueDate,
        notes: input.notes,
        seller: JSON.stringify(seller),
        buyer: JSON.stringify(buyer),
        createdBy: createdBy.slice(0, 255)
      },
      tx
    );
    for (const [i, l] of lines.entries()) {
      await select(
        `INSERT INTO platform_invoice_lines (invoice_id, kind, description, quantity, unit_price, amount, recurring, source_ref, sort)
         VALUES (:invoiceId, :kind, :description, :quantity, :unitPrice, :amount, :recurring, :sourceRef, :sort) RETURNING id`,
        { invoiceId: row.id, kind: l.kind, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, amount: l.amount, recurring: l.recurring, sourceRef: l.sourceRef, sort: i },
        tx
      );
    }
    return normalizeInvoice({ ...row, organization_name: org.name });
  };
  return t ? run(t) : inTransaction(run);
}

export async function createManualInvoice(input: ManualInvoiceInput, createdBy: string): Promise<Invoice> {
  return insertInvoice({ ...input, customizationId: null }, createdBy);
}

export async function listInvoices(filter: { status?: InvoiceStatus; organizationId?: string; customizationId?: string; kind?: InvoiceKind } = {}): Promise<Invoice[]> {
  const where: string[] = [];
  if (filter.status) where.push('i.status = :status');
  if (filter.organizationId) where.push('i.organization_id = :organizationId');
  if (filter.customizationId) where.push('i.customization_id = :customizationId');
  if (filter.kind) where.push('i.kind = :kind');
  const rows = await select<Invoice>(
    `SELECT i.*, o.name AS organization_name FROM platform_invoices i JOIN organizations o ON o.id = i.organization_id
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY i.created_at DESC LIMIT 500`,
    filter
  );
  return rows.map(normalizeInvoice);
}

export async function findInvoice(id: string, t?: Transaction, forUpdate = false): Promise<Invoice | null> {
  const rows = await select<Invoice>(
    `SELECT i.*, o.name AS organization_name FROM platform_invoices i JOIN organizations o ON o.id = i.organization_id
     WHERE i.id = :id ${forUpdate ? 'FOR UPDATE OF i' : ''}`,
    { id },
    t
  );
  return rows[0] ? normalizeInvoice(rows[0]) : null;
}

export async function listInvoiceLines(invoiceId: string): Promise<StoredInvoiceLine[]> {
  const rows = await select<{ id: string; kind: InvoiceLine['kind']; description: string; quantity: string; unit_price: string; amount: string; recurring: boolean; source_ref: string }>(
    'SELECT * FROM platform_invoice_lines WHERE invoice_id = :invoiceId ORDER BY sort, id',
    { invoiceId }
  );
  return rows.map((r) => ({ id: r.id, kind: r.kind, description: r.description, quantity: num(r.quantity), unitPrice: num(r.unit_price), amount: num(r.amount), recurring: r.recurring, sourceRef: r.source_ref }));
}

/** Issue or void by hand. "Paid" by hand records a verified payment for what is still due. */
export async function setInvoiceStatus(id: string, status: InvoiceStatus, paymentRef = '', by = ''): Promise<void> {
  await inTransaction(async (t) => {
    const invoice = await findInvoice(id, t, true);
    if (!invoice) throw new InvoiceInputError('Invoice not found.');
    if (!canTransition(invoice.status, status)) throw new InvoiceInputError(`An invoice that is ${invoice.status} can't become ${status}.`);
    if (status === 'paid') {
      const due = Math.round((invoice.total - invoice.amount_paid) * 100) / 100;
      if (due > 0) {
        const receipt = await nextNumber(t, 'platform_payments', 'receipt_number', 'RCPT');
        await select(
          `INSERT INTO platform_payments (invoice_id, organization_id, amount, method, reference, paid_on, status, recorded_by, verified_by, verified_at, receipt_number, notes)
           VALUES (:id, :orgId, :due, 'other', :ref, :today, 'verified', :by, :by, NOW(), :receipt, 'Marked paid') RETURNING id`,
          { id, orgId: invoice.organization_id, due, ref: paymentRef.slice(0, 120), today: todayIst(), by: by.slice(0, 255), receipt },
          t
        );
      }
      await recomputeInvoicePaid(id, t, paymentRef);
      return;
    }
    await select(
      `UPDATE platform_invoices SET status = :status,
         issued_at = CASE WHEN :status = 'issued' THEN NOW() ELSE issued_at END,
         invoice_date = CASE WHEN :status = 'issued' THEN CAST(:today AS date) ELSE invoice_date END,
         updated_at = NOW()
       WHERE id = :id RETURNING id`,
      { id, status, today: todayIst() },
      t
    );
  });
}

async function recomputeInvoicePaid(invoiceId: string, t: Transaction, paymentRef?: string): Promise<void> {
  const invoice = await findInvoice(invoiceId, t, true);
  if (!invoice) return;
  const [{ paid }] = await select<{ paid: string }>(
    `SELECT COALESCE(SUM(amount), 0) AS paid FROM platform_payments WHERE invoice_id = :invoiceId AND status = 'verified'`,
    { invoiceId },
    t
  );
  const amountPaid = num(paid);
  const status = statusAfterPayments(invoice.status, invoice.total, amountPaid);
  await select(
    `UPDATE platform_invoices SET amount_paid = :amountPaid, status = :status,
       paid_at = CASE WHEN :status = 'paid' THEN COALESCE(paid_at, NOW()) ELSE NULL END,
       payment_ref = CASE WHEN :ref <> '' THEN :ref ELSE payment_ref END,
       updated_at = NOW()
     WHERE id = :invoiceId RETURNING id`,
    { invoiceId, amountPaid, status, ref: (paymentRef ?? '').slice(0, 120) },
    t
  );
  if (status === 'paid' && invoice.kind === 'subscription' && invoice.period_end) await extendServiceForPaidInvoice(invoice.organization_id, invoice.period_end, t);
}

/* ------------------------------ subscription ------------------------------ */

/** Live, priced module grants of an organization (assigned / promo / custom). */
async function pricedGrants(orgId: string, now: Date): Promise<PricedGrant[]> {
  const [overrides, modules] = await Promise.all([listOrgOverrides(orgId), listModules()]);
  const names = new Map(modules.map((m) => [m.key, m.name]));
  return overrides
    .filter((o) => o.source !== 'restriction' && overrideIsLive(o, now) && (o.priceMonthly ?? 0) > 0)
    .map((o) => ({ moduleKey: o.moduleKey, moduleName: names.get(o.moduleKey) || o.moduleKey, priceMonthly: o.priceMonthly ?? 0, source: o.source }));
}

/**
 * Plan modules the Platform turned off for this organization (live
 * restrictions on a module the plan or custom plan includes), each at its
 * Module Master monthly price — credited on the bill (moduleCreditLines).
 */
export async function moduleCreditsFor(orgId: string, planModules: readonly string[], now = new Date()): Promise<ModuleCredit[]> {
  if (!planModules.length) return [];
  const [overrides, modules] = await Promise.all([listOrgOverrides(orgId), listModules()]);
  const inPlan = new Set(planModules);
  const byKey = new Map(modules.map((m) => [m.key, m]));
  const seen = new Set<string>();
  const out: ModuleCredit[] = [];
  for (const o of overrides) {
    if (o.source !== 'restriction' || !overrideIsLive(o, now) || !inPlan.has(o.moduleKey) || seen.has(o.moduleKey)) continue;
    seen.add(o.moduleKey);
    const m = byKey.get(o.moduleKey);
    const price = Number(m?.priceMonthly ?? 0);
    if (price > 0) out.push({ moduleKey: o.moduleKey, moduleName: m?.name || o.moduleKey, priceMonthly: price });
  }
  return out;
}

/** Priced module grants (+) and plan modules turned off (−), for showing next to the plan bill. */
export async function moduleBillAdjustments(orgId: string, planModules: readonly string[], now = new Date()): Promise<{ label: string; amount: number }[]> {
  const [grants, credits] = await Promise.all([pricedGrants(orgId, now), moduleCreditsFor(orgId, planModules, now)]);
  return [
    ...grants.map((g) => ({ label: `Module on: ${g.moduleName}`, amount: g.priceMonthly })),
    ...credits.map((c) => ({ label: `Module off: ${c.moduleName}`, amount: -c.priceMonthly }))
  ];
}

async function recurringCustomizationFees(orgId: string): Promise<RecurringCustomizationFee[]> {
  const rows = await select<{ id: string; number: string; title: string; status: string; recurring_fee: string; maintenance_fee: string; module_key: string | null }>(
    `SELECT id, number, title, status, recurring_fee, maintenance_fee, module_key FROM customization_requests
     WHERE organization_id = :orgId AND (recurring_fee > 0 OR maintenance_fee > 0)`,
    { orgId }
  );
  return rows.map((r) => ({ requestId: r.id, number: r.number, title: r.title, status: r.status, recurringFee: num(r.recurring_fee), maintenanceFee: num(r.maintenance_fee), moduleKey: r.module_key }));
}

/** The organization's infrastructure lines for a month; reads usage only when the setting needs it. */
async function infrastructureFor(orgId: string): Promise<{ billing: InfraBilling; charges: InfraCharges }> {
  const billing = await getInfraBilling(orgId);
  const needsUsage = billing.mode === 'usage' && (billing.dbRatePerGb > 0 || billing.fileRatePerGb > 0);
  const usage = needsUsage ? await infraUsageFor(orgId) : null;
  return { billing, charges: infrastructureCharges(billing, usage) };
}

export interface SubscriptionPreview {
  planId: string | null;
  planName: string;
  /** Monthly lines of the subscription invoice — infrastructure ones included unless billed separately. */
  lines: InvoiceLine[];
  /** Installation still to be charged: added once to the next subscription invoice, after every discount. */
  installation: InvoiceLine | null;
  /** Negotiated discount for one month, ₹ (taken off before GST). */
  monthlyDiscount: number;
  /** monthly: one month per invoice; yearly: 12 months less the annual discount, once a year. */
  cycle: BillingCycle;
  annualDiscountPct: number;
  /** The plan is billed at the organization's locked prices. */
  locked: boolean;
  /** Module Master add-ons and priced grants the organization holds but isn't charged for this month, and why. */
  notBilled: { key: string; name: string; reason: string }[];
  infrastructure: { billing: InfraBilling; charges: InfraCharges };
}

/** What a month's invoices for this organization would contain (no write). */
export async function previewSubscription(orgId: string, now = new Date()): Promise<SubscriptionPreview | null> {
  const org = await loadOrg(orgId);
  if (!org) return null;
  const profile = org.profile ?? {};
  const planId = typeof profile.plan === 'string' ? profile.plan : null;
  const { custom, addOns, lock, cycle, discount } = readOrgBilling(profile);
  const [plan, { rules }] = await Promise.all([planId && planId !== CUSTOM_PLAN_ID ? getPlatformPlan(planId) : Promise.resolve(null), getPricingRules()]);
  // The organization's locked prices when it has them (never today's list prices); see lib/platform/subscriptionPricing.ts.
  const bill = orgMonthlyBill({ plan, custom, addOns, employees: org.user_count, lock, discount, tiers: rules.tiers });
  const [{ items }, grants, customizations, infrastructure, installation] = await Promise.all([
    getAddOns(), pricedGrants(orgId, now), recurringCustomizationFees(orgId), infrastructureFor(orgId), dueInstallation(orgId, profile)
  ]);
  const planName = custom ? 'Custom' : plan?.name || planId || 'Subscription';
  const addOnNames = new Map(items.map((i) => [i.key, i.name]));
  // A Module Master add-on (§21) or a priced module grant (§23) is charged only
  // while the organization can use the module. Entitlements are read only when
  // there is one of either; a failure refuses the preview and the invoice
  // rather than charging for a module the organization may not have.
  const needsEntitlements = grants.length > 0 || bill.addOns.some((a) => a.key.startsWith(MODULE_ADDON_PREFIX));
  const entitlements = needsEntitlements ? await resolveOrgEntitlements(orgId, now) : new Map();
  const notBilled = notBilledModuleAddOns(bill.addOns, entitlements);
  const skippedGrants = notBilledGrants(grants, entitlements);
  const planModules = (custom?.modules ?? plan?.modules ?? []) as string[];
  const moduleCredits = await moduleCreditsFor(orgId, planModules, now);
  const lines = subscriptionLines({ planName, bill, addOnNames, grants, customizations, notBilled, notBilledGrants: skippedGrants, moduleCredits });
  if (infrastructure.charges.target === 'subscription') lines.push(...infrastructure.charges.lines);
  const grantName = new Map(grants.map((g) => [g.moduleKey, g.moduleName]));
  return {
    planId,
    planName,
    lines,
    installation,
    monthlyDiscount: bill.discount,
    cycle,
    annualDiscountPct: lock?.annualDiscountPct ?? rules.annualDiscountPct,
    locked: bill.locked,
    notBilled: [
      ...[...notBilled].map(([key, reason]) => ({ key, name: addOnNames.get(key) || key, reason })),
      ...[...skippedGrants].map(([moduleKey, reason]) => ({ key: `grant:${moduleKey}`, name: `${grantName.get(moduleKey) || moduleKey} (priced grant)`, reason }))
    ],
    infrastructure
  };
}

function dueDateFor(periodStart: string, dueDays: number): string {
  const due = new Date(`${periodStart}T00:00:00Z`);
  due.setUTCDate(due.getUTCDate() + Math.max(0, dueDays) - 1);
  return due.toISOString().slice(0, 10);
}

/** The billing period starting at `month`: that month, or 12 months for a yearly subscription. */
function cyclePeriod(month: string, months: number): { start: string; end: string } {
  const first = monthPeriod(month);
  if (months <= 1) return first;
  const [y, m] = month.split('-').map(Number);
  const endMonth = new Date(Date.UTC(y, m - 1 + months - 1, 1));
  return { start: first.start, end: monthPeriod(endMonth.toISOString().slice(0, 7)).end };
}

/**
 * Drafts one invoice of `kind` for the period unless one (not void) already
 * covers any of it — so a month inside a yearly invoice is never billed again.
 */
async function draftMonthlyInvoice(
  orgId: string,
  kind: 'subscription' | 'infrastructure',
  month: string,
  planId: string | null,
  lines: InvoiceLine[],
  createdBy: string,
  dueDays: number,
  options: { discount?: number; months?: number; notes?: string; installation?: InvoiceLine | null } = {}
): Promise<Invoice> {
  const period = cyclePeriod(month, options.months ?? 1);
  const gst = await getGstSettings();
  return inTransaction(async (t) => {
    await select('SELECT pg_advisory_xact_lock(hashtext(:k))', { k: `${kind}:${orgId}` }, t);
    const existing = await select<{ number: string }>(
      `SELECT number FROM platform_invoices WHERE organization_id = :orgId AND kind = :kind AND status <> 'void'
         AND period_start <= CAST(:end AS date) AND period_end >= CAST(:start AS date) LIMIT 1`,
      { orgId, kind, start: period.start, end: period.end },
      t
    );
    if (existing.length) throw new InvoiceInputError(`${existing[0].number} already bills ${month}.`);
    // Looked up again under the lock: another month's invoice may have taken it meanwhile.
    const installation = await keepIfDue(orgId, options.installation ?? null, t);
    return insertInvoice(
      {
        organizationId: orgId, kind, periodStart: period.start, periodEnd: period.end, dueDate: dueDateFor(period.start, dueDays), gstRate: gst.defaultRate,
        discount: options.discount ?? 0, planId, notes: options.notes ?? '', lines: installation ? [...lines, installation] : lines
      },
      createdBy,
      t
    );
  });
}

/**
 * Drafts the subscription invoice of `month` (yyyy-mm) for one organization,
 * with its installation when that hasn't been charged yet.
 * Refused when one already exists for that month (void ones aside), when
 * there is nothing to bill, or when the infrastructure usage charge
 * can't be worked out (never drafted with a charge silently missing).
 */
export async function generateSubscriptionInvoice(orgId: string, month: string, createdBy: string, dueDays = 15): Promise<Invoice> {
  monthPeriod(month);
  const preview = await previewSubscription(orgId);
  if (!preview) throw new InvoiceInputError('Organization not found.');
  if (preview.infrastructure.charges.problem) throw new InvoiceInputError(preview.infrastructure.charges.problem);
  if (!preview.lines.length && !preview.installation) throw new InvoiceInputError('Nothing recurring to bill: no agreed price, priced module or agreed recurring fee.');
  // Monthly, or the year in one invoice: the same cycle rule as every quote (cycleCharges).
  const billed = cycleInvoice(preview.lines, preview.monthlyDiscount, preview.cycle, preview.annualDiscountPct);
  return draftMonthlyInvoice(orgId, 'subscription', month, preview.planId, billed.lines, createdBy, dueDays, { discount: billed.discount, months: billed.months, notes: billed.note, installation: preview.installation });
}

/** Drafts the separate infrastructure invoice of `month` — only for an organization whose infrastructure is billed separately. */
export async function generateInfrastructureInvoice(orgId: string, month: string, createdBy: string, dueDays = 15): Promise<Invoice> {
  monthPeriod(month);
  const { charges } = await infrastructureFor(orgId);
  if (charges.problem) throw new InvoiceInputError(charges.problem);
  if (charges.target !== 'separate' || !charges.lines.length) throw new InvoiceInputError('Infrastructure isn’t billed separately for this organization.');
  return draftMonthlyInvoice(orgId, 'infrastructure', month, null, charges.lines, createdBy, dueDays);
}

export interface MonthlyRunResult {
  created: { orgId: string; number: string; kind: 'subscription' | 'infrastructure' }[];
  skipped: { orgId: string; name: string; reason: string }[];
}

/** One organization's invoices for the month: subscription, then the separate infrastructure one when it has it. */
async function generateForOrg(org: { id: string; name: string }, month: string, createdBy: string, result: MonthlyRunResult): Promise<void> {
  const attempt = async (kind: 'subscription' | 'infrastructure', run: () => Promise<Invoice>) => {
    try {
      const invoice = await run();
      result.created.push({ orgId: org.id, number: invoice.number, kind });
    } catch (error) {
      const label = kind === 'infrastructure' ? 'Infrastructure: ' : '';
      result.skipped.push({ orgId: org.id, name: org.name, reason: label + (error instanceof InvoiceInputError ? error.message : 'Failed — see the server log.') });
      if (!(error instanceof InvoiceInputError)) console.error('[billing] monthly invoice failed', kind, org.id, error instanceof Error ? error.message : error);
    }
  };
  await attempt('subscription', () => generateSubscriptionInvoice(org.id, month, createdBy));
  const billing = await getInfraBilling(org.id).catch(() => null);
  if (billing?.mode === 'separate') await attempt('infrastructure', () => generateInfrastructureInvoice(org.id, month, createdBy));
}

/** Drafts `month`'s invoices for one organization (subscription + separate infrastructure). */
export async function generateMonthlyInvoices(orgId: string, month: string, createdBy: string): Promise<MonthlyRunResult> {
  monthPeriod(month);
  const [org] = await select<{ id: string; name: string }>('SELECT id, name FROM organizations WHERE id = :orgId', { orgId });
  if (!org) throw new InvoiceInputError('Organization not found.');
  const result: MonthlyRunResult = { created: [], skipped: [] };
  await generateForOrg(org, month, createdBy, result);
  return result;
}

/** Drafts `month`'s invoices for every active organization; one failure never stops the rest. */
export async function generateSubscriptionInvoices(month: string, createdBy: string): Promise<MonthlyRunResult> {
  monthPeriod(month);
  const orgs = await select<{ id: string; name: string }>(`SELECT id, name FROM organizations WHERE status = 'active' ORDER BY name`);
  const result: MonthlyRunResult = { created: [], skipped: [] };
  for (const o of orgs) await generateForOrg(o, month, createdBy, result);
  return result;
}

/* --------------------------------- payments --------------------------------- */

export async function listPayments(filter: { invoiceId?: string; status?: PaymentStatus; organizationId?: string } = {}): Promise<Payment[]> {
  const where: string[] = [];
  if (filter.invoiceId) where.push('p.invoice_id = :invoiceId');
  if (filter.status) where.push('p.status = :status');
  if (filter.organizationId) where.push('p.organization_id = :organizationId');
  const rows = await select<Payment>(
    `SELECT p.*, i.number AS invoice_number, o.name AS organization_name
     FROM platform_payments p JOIN platform_invoices i ON i.id = p.invoice_id JOIN organizations o ON o.id = p.organization_id
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY p.recorded_at DESC LIMIT 500`,
    filter
  );
  return rows.map(normalizePayment);
}

export async function findPayment(id: string): Promise<Payment | null> {
  const rows = await select<Payment>(
    `SELECT p.*, i.number AS invoice_number, o.name AS organization_name
     FROM platform_payments p JOIN platform_invoices i ON i.id = p.invoice_id JOIN organizations o ON o.id = p.organization_id
     WHERE p.id = :id`,
    { id }
  );
  return rows[0] ? normalizePayment(rows[0]) : null;
}

/** total − verified − pending: what a new payment may still cover. */
export async function invoiceBalance(invoiceId: string): Promise<number> {
  const [row] = await select<{ total: string; taken: string }>(
    `SELECT i.total, COALESCE((SELECT SUM(amount) FROM platform_payments p WHERE p.invoice_id = i.id AND p.status <> 'rejected'), 0) AS taken
     FROM platform_invoices i WHERE i.id = :invoiceId`,
    { invoiceId }
  );
  return row ? Math.round((num(row.total) - num(row.taken)) * 100) / 100 : 0;
}

/** Records an offline payment as pending verification. */
export async function recordPayment(invoice: Invoice, input: PaymentInput, recordedBy: string, proofFile: File | null): Promise<Payment> {
  if (invoice.status !== 'issued' && invoice.status !== 'partially_paid') throw new InvoiceInputError('Payments can be recorded against an issued invoice.');
  let proof: Payment['proof'] = null;
  if (proofFile && proofFile.size > 0) {
    if (proofFile.size > 10 * 1024 * 1024) throw new InvoiceInputError('Proof of payment: 10 MB at most.');
    const safeName = (proofFile.name || 'proof').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80);
    const stored = await putPlatformFile(invoice.organization_id, `payments/${invoice.id}/${crypto.randomUUID()}-${safeName}`, proofFile, recordedBy);
    proof = { pathname: stored.pathname, name: safeName, size: stored.size, contentType: stored.contentType };
  }
  const id = await inTransaction(async (t) => {
    await findInvoice(invoice.id, t, true);
    const [row] = await select<{ id: string }>(
      `INSERT INTO platform_payments (invoice_id, organization_id, amount, method, reference, paid_on, proof, notes, recorded_by)
       VALUES (:invoiceId, :orgId, :amount, :method, :reference, :paidOn, CAST(:proof AS jsonb), :notes, :by) RETURNING id`,
      { invoiceId: invoice.id, orgId: invoice.organization_id, ...input, proof: proof ? JSON.stringify(proof) : null, by: recordedBy.slice(0, 255) },
      t
    );
    return row.id;
  });
  return (await findPayment(id)) as Payment;
}

/**
 * Verifies a pending payment: gives it a receipt number and updates the
 * invoice. The person who recorded it may not verify it, unless `selfAllowed`
 * (a platform owner).
 */
export async function verifyPayment(paymentId: string, by: { email: string; selfAllowed: boolean }): Promise<Payment> {
  await inTransaction(async (t) => {
    const [p] = await select<{ id: string; invoice_id: string; status: string; recorded_by: string }>(
      'SELECT id, invoice_id, status, recorded_by FROM platform_payments WHERE id = :paymentId FOR UPDATE',
      { paymentId },
      t
    );
    if (!p) throw new InvoiceInputError('Payment not found.');
    if (p.status !== 'pending') throw new InvoiceInputError(`This payment is already ${p.status}.`);
    if (!by.selfAllowed && p.recorded_by.toLowerCase() === by.email.toLowerCase()) throw new InvoiceInputError('Someone other than the person who recorded it must verify this payment.');
    const receipt = await nextNumber(t, 'platform_payments', 'receipt_number', 'RCPT');
    await select(
      `UPDATE platform_payments SET status = 'verified', verified_by = :by, verified_at = NOW(), receipt_number = :receipt WHERE id = :paymentId RETURNING id`,
      { paymentId, by: by.email.slice(0, 255), receipt },
      t
    );
    await recomputeInvoicePaid(p.invoice_id, t);
  });
  return (await findPayment(paymentId)) as Payment;
}

export async function rejectPayment(paymentId: string, reason: string, by: string): Promise<Payment> {
  if (!reason.trim()) throw new InvoiceInputError('Say why the payment is rejected.');
  await inTransaction(async (t) => {
    const [p] = await select<{ status: string }>('SELECT status FROM platform_payments WHERE id = :paymentId FOR UPDATE', { paymentId }, t);
    if (!p) throw new InvoiceInputError('Payment not found.');
    if (p.status !== 'pending') throw new InvoiceInputError(`This payment is already ${p.status}.`);
    await select(
      `UPDATE platform_payments SET status = 'rejected', verified_by = :by, verified_at = NOW(), rejected_reason = :reason WHERE id = :paymentId RETURNING id`,
      { paymentId, by: by.slice(0, 255), reason: reason.trim().slice(0, 1000) },
      t
    );
  });
  return (await findPayment(paymentId)) as Payment;
}

export { inTransaction as billingTransaction, select as billingSelect };
