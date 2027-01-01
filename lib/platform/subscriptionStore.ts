import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../db';
import { runUnscoped } from '../tenant/context';
import { invalidateEntitlements } from './entitlementCache';
import { findOrganization } from './store';
import { getAddOns, getPricingRules } from './pricing';
export { getPricingRules, savePricingRules, type PricingRulesRecord } from './pricing';
import { getPlatformPlan, listPlatformPlans, type PlatformPlan } from './planStore';
import { allocateDocumentNumber, billingTransaction, getGstSettings } from './billing';
import { addOnForPricing, CUSTOM_PLAN_ID, orgMonthlyBill, readOrgBilling, type AddOnItem, type OrgAddOn, type PricingModel } from './pricingShared';
import {
  calculateSubscription,
  fromPaise,
  lockPrices,
  type BillingCycle,
  type NegotiatedTerms,
  type OneTimeCharge,
  type PriceDiscount,
  type PriceLock,
  type PricePlan,
  type PricingRules,
  type RecurringService,
  type SubscriptionPrice
} from './subscriptionPricing';
import type { GstSettings } from './gst';

// Subscription pricing — the server side of lib/platform/subscriptionPricing.ts.
// Loads the catalog the calculator prices from (plans, add-ons, billing rules,
// GST), keeps the price and subscription history, renews organizations onto
// current prices and stores quotations. Server only; control plane (raw SQL,
// unscoped).

async function select<T>(sql: string, replacements: Record<string, unknown> = {}, transaction?: Transaction): Promise<T[]> {
  return (await runUnscoped(() => sequelize.query(sql, { replacements, type: QueryTypes.SELECT, transaction }))) as T[];
}

async function exec(sql: string, replacements: Record<string, unknown> = {}, transaction?: Transaction): Promise<void> {
  await runUnscoped(() => sequelize.query(sql, { replacements, transaction }));
}

/* ---------------------------------- price history ---------------------------------- */

export type PriceEntity = 'plan' | 'addon_catalog' | 'pricing_rules' | 'pricing_model' | 'gst' | 'module_price' | 'module_pricing';

/** Appends one change to the price history. Never throws: history must not block the change it records. */
export async function recordPriceChange(entity: PriceEntity, entityId: string, before: unknown, after: unknown, by: string, note = ''): Promise<void> {
  try {
    await exec(
      `INSERT INTO platform_price_history (entity, entity_id, before, after, note, changed_by)
       VALUES (:entity, :entityId, CAST(:before AS jsonb), CAST(:after AS jsonb), :note, :by)`,
      { entity, entityId: entityId.slice(0, 80), before: JSON.stringify(before ?? null), after: JSON.stringify(after ?? null), note: note.slice(0, 1000), by: by.slice(0, 255) }
    );
  } catch (error) {
    console.error('[platform] price history write failed', entity, entityId, error instanceof Error ? error.message : error);
  }
}

export interface PriceHistoryRow {
  id: string;
  entity: PriceEntity;
  entity_id: string;
  before: unknown;
  after: unknown;
  note: string;
  changed_by: string;
  changed_at: string;
}

export async function listPriceHistory(limit = 200): Promise<PriceHistoryRow[]> {
  try {
    return await select<PriceHistoryRow>('SELECT * FROM platform_price_history ORDER BY changed_at DESC, id DESC LIMIT :limit', { limit });
  } catch {
    return [];
  }
}

/* ---------------------------------- the catalog ---------------------------------- */

export interface PricingCatalog {
  plans: PlatformPlan[];
  addOns: AddOnItem[];
  rules: PricingRules;
  gst: GstSettings;
  /** GST charged: the default rate when the seller is registered, else 0 (same rule as invoices). */
  gstRate: number;
  /** The pricing model (Platform → Pricing model): storage price on /pricing. */
  model?: PricingModel;
}

/** GST actually charged — the same rule insertInvoice applies. Pure. */
export function effectiveGstRate(gst: Pick<GstSettings, 'sellerGstin' | 'defaultRate'>): number {
  return gst.sellerGstin ? gst.defaultRate : 0;
}

export async function loadPricingCatalog(): Promise<PricingCatalog> {
  const [plans, { items, model }, { rules }, gst] = await Promise.all([listPlatformPlans(), getAddOns(), getPricingRules(), getGstSettings()]);
  return { plans, addOns: items, rules, gst, gstRate: effectiveGstRate(gst), model };
}

/** A saved plan in the calculator's shape. Pure. */
export function pricePlanOf(p: Pick<PlatformPlan, 'id' | 'name' | 'price_monthly' | 'included_users' | 'extra_user_price' | 'modules'>): PricePlan {
  return { id: p.id, name: p.name, priceMonthly: p.price_monthly, includedEmployees: p.included_users, extraEmployeePrice: p.extra_user_price, modules: p.modules };
}

export class PricingInputError extends Error {}

/**
 * Prices a selection from a browser (plan id, employees, cycle, add-on keys)
 * at today's list prices. Prices are looked up here; nothing priced comes
 * from the request. `publicOnly`: only plans and add-ons on offer.
 */
export function quoteSelection(
  catalog: PricingCatalog,
  selection: { planId: string; employees: number; cycle: BillingCycle; addOnKeys: string[] },
  publicOnly: boolean
): SubscriptionPrice {
  const plan = catalog.plans.find((p) => p.id === selection.planId && !p.archived_at && (!publicOnly || (p.is_public && p.is_active)));
  if (!plan) throw new PricingInputError('That plan is not available.');
  const byKey = new Map(catalog.addOns.filter((a) => a.active && (!publicOnly || a.kind === 'feature')).map((a) => [a.key, a]));
  const unknown = selection.addOnKeys.filter((k) => !byKey.has(k));
  if (unknown.length) throw new PricingInputError('One of the selected add-ons is not available.');
  const price = calculateSubscription({
    plan: pricePlanOf(plan),
    employees: selection.employees,
    addOns: selection.addOnKeys.map((k) => addOnForPricing(byKey.get(k)!)),
    cycle: selection.cycle,
    rules: catalog.rules,
    gstRate: catalog.gstRate
  });
  return price;
}

/* -------------------------------- subscription history -------------------------------- */

export type SubscriptionChangeType = 'migrated' | 'new' | 'upgrade' | 'downgrade' | 'change' | 'renewal';

export interface SubscriptionHistoryRow {
  id: string;
  organization_id: string;
  organization_name?: string;
  change_type: SubscriptionChangeType;
  from_plan: string | null;
  to_plan: string | null;
  cycle: BillingCycle;
  employees: number;
  price_lock: PriceLock | null;
  add_ons: OrgAddOn[];
  discount: PriceDiscount | null;
  monthly_subtotal: number | null;
  note: string;
  created_by: string;
  created_at: string;
}

/** upgrade / downgrade by list price (then employees included), else change. Pure. */
export function classifyPlanChange(
  from: Pick<PlatformPlan, 'id' | 'price_monthly' | 'included_users'> | null,
  to: Pick<PlatformPlan, 'id' | 'price_monthly' | 'included_users'> | null
): SubscriptionChangeType {
  if (!from) return 'new';
  if (!to || from.id === to.id) return 'change';
  const rank = (p: Pick<PlatformPlan, 'price_monthly' | 'included_users'>) => [p.price_monthly ?? Number.MAX_SAFE_INTEGER, p.included_users ?? Number.MAX_SAFE_INTEGER];
  const [a, b] = [rank(from), rank(to)];
  if (b[0] !== a[0]) return b[0] > a[0] ? 'upgrade' : 'downgrade';
  if (b[1] !== a[1]) return b[1] > a[1] ? 'upgrade' : 'downgrade';
  return 'change';
}

export async function recordSubscriptionChange(input: {
  organizationId: string;
  changeType: SubscriptionChangeType;
  fromPlan: string | null;
  toPlan: string | null;
  cycle: BillingCycle;
  employees: number;
  lock: PriceLock | null;
  addOns: OrgAddOn[];
  discount: PriceDiscount | null;
  monthlySubtotal: number | null;
  note?: string;
  by: string;
}): Promise<void> {
  try {
    await exec(
      `INSERT INTO platform_subscription_history (organization_id, change_type, from_plan, to_plan, cycle, employees, price_lock, add_ons, discount, monthly_subtotal, note, created_by)
       VALUES (:orgId, :type, :fromPlan, :toPlan, :cycle, :employees, CAST(:lock AS jsonb), CAST(:addOns AS jsonb), CAST(:discount AS jsonb), :subtotal, :note, :by)`,
      {
        orgId: input.organizationId,
        type: input.changeType,
        fromPlan: input.fromPlan,
        toPlan: input.toPlan,
        cycle: input.cycle,
        employees: Math.max(0, Math.floor(input.employees)),
        lock: JSON.stringify(input.lock),
        addOns: JSON.stringify(input.addOns),
        discount: JSON.stringify(input.discount),
        subtotal: input.monthlySubtotal,
        note: (input.note ?? '').slice(0, 1000),
        by: input.by.slice(0, 255)
      }
    );
  } catch (error) {
    console.error('[platform] subscription history write failed', input.organizationId, error instanceof Error ? error.message : error);
  }
}

export async function listSubscriptionHistory(organizationId?: string, limit = 200): Promise<SubscriptionHistoryRow[]> {
  try {
    const rows = await select<SubscriptionHistoryRow>(
      `SELECT h.*, o.name AS organization_name FROM platform_subscription_history h
         LEFT JOIN organizations o ON o.id = h.organization_id
        ${organizationId ? 'WHERE h.organization_id = :organizationId' : ''}
        ORDER BY h.created_at DESC LIMIT :limit`,
      { organizationId: organizationId ?? null, limit }
    );
    return rows.map((r) => ({ ...r, monthly_subtotal: r.monthly_subtotal === null ? null : Number(r.monthly_subtotal), add_ons: Array.isArray(r.add_ons) ? r.add_ons : [] }));
  } catch {
    return [];
  }
}

/* ------------------------------------ the organization ------------------------------------ */

/** Saves the organization's price lock, billing cycle and negotiated discount. */
export async function setOrganizationTerms(orgId: string, terms: { lock: PriceLock | null; cycle: BillingCycle; discount: PriceDiscount | null }, t?: Transaction): Promise<void> {
  const patch: Record<string, unknown> = { billingCycle: terms.cycle };
  if (terms.lock) patch.priceLock = terms.lock;
  if (terms.discount) patch.billingDiscount = terms.discount;
  await exec(
    `UPDATE organizations
        SET profile = (COALESCE(profile, '{}'::jsonb) - 'priceLock' - 'billingCycle' - 'billingDiscount') || CAST(:patch AS jsonb),
            updated_at = NOW()
      WHERE id = :orgId`,
    { orgId, patch: JSON.stringify(patch) },
    t
  );
}

/** The organization with its live employee count (from its own database when it has one). */
async function loadOrgForPricing(orgId: string): Promise<{ id: string; profile: Record<string, unknown> | null; employees: number } | null> {
  const org = await findOrganization(orgId);
  return org ? { id: org.id, profile: (org.profile ?? null) as Record<string, unknown> | null, employees: org.user_count ?? 0 } : null;
}

export interface RenewalPreview {
  planId: string;
  planName: string;
  /** Monthly subtotal at the locked prices (before GST). */
  currentMonthly: number;
  /** Monthly subtotal at today's list prices. */
  renewedMonthly: number;
  lock: PriceLock | null;
  /** Add-ons as they would be after renewal: today's catalog price and scaling. */
  addOns: OrgAddOn[];
}

/** The org's add-ons at today's catalog prices; ones no longer offered keep their agreed price. Pure. */
export function renewedAddOns(held: readonly OrgAddOn[], catalog: readonly AddOnItem[]): OrgAddOn[] {
  const byKey = new Map(catalog.map((i) => [i.key, i]));
  return held.map((a) => {
    const item = byKey.get(a.key);
    if (!item || !item.active || item.priced === false) return { ...a };
    const scaling = item.charge;
    return { key: a.key, priceMonthly: item.unitPrice, ...(scaling !== 'flat' ? { scaling } : {}) };
  });
}

/** What renewing at today's prices would change for this organization (no write). null = nothing to renew. */
export async function previewRenewal(orgId: string): Promise<RenewalPreview | null> {
  const org = await loadOrgForPricing(orgId);
  if (!org) return null;
  const profile = org.profile ?? {};
  const planId = typeof profile.plan === 'string' ? profile.plan : '';
  if (!planId || planId === CUSTOM_PLAN_ID) return null;
  const [plan, { items }, { rules }] = await Promise.all([getPlatformPlan(planId), getAddOns(), getPricingRules()]);
  if (!plan) return null;
  const billing = readOrgBilling(profile);
  const current = orgMonthlyBill({ plan, addOns: billing.addOns, employees: org.employees, lock: billing.lock, discount: billing.discount, tiers: rules.tiers });
  const addOns = renewedAddOns(billing.addOns, items);
  const renewed = orgMonthlyBill({ plan, addOns, employees: org.employees, discount: billing.discount, tiers: rules.tiers });
  return { planId, planName: plan.name, currentMonthly: current.total, renewedMonthly: renewed.total, lock: billing.lock, addOns };
}

/**
 * Renews an organization onto today's list prices: a new price lock for its
 * plan and the billing rules, and its add-ons at today's catalog prices.
 * Deliberate and audited by the caller; recorded in the subscription history.
 */
export async function renewOrganization(orgId: string, by: string, note = ''): Promise<{ before: RenewalPreview; lock: PriceLock }> {
  const preview = await previewRenewal(orgId);
  if (!preview) throw new PricingInputError('Only an organization on a standard plan can be renewed onto list prices.');
  const org = await loadOrgForPricing(orgId);
  const plan = await getPlatformPlan(preview.planId);
  if (!org || !plan) throw new PricingInputError('Organization or plan not found.');
  const { rules } = await getPricingRules();
  const billing = readOrgBilling(org.profile);
  const lock = lockPrices(pricePlanOf(plan), rules, by);
  await billingTransaction(async (t) => {
    await exec(
      `UPDATE organizations SET profile = (COALESCE(profile, '{}'::jsonb) - 'addOns') || CAST(:patch AS jsonb), updated_at = NOW() WHERE id = :orgId`,
      { orgId, patch: JSON.stringify({ addOns: preview.addOns }) },
      t
    );
    await setOrganizationTerms(orgId, { lock, cycle: billing.cycle, discount: billing.discount }, t);
  });
  invalidateEntitlements(orgId);
  await recordSubscriptionChange({
    organizationId: orgId,
    changeType: 'renewal',
    fromPlan: preview.planId,
    toPlan: preview.planId,
    cycle: billing.cycle,
    employees: org.employees,
    lock,
    addOns: preview.addOns,
    discount: billing.discount,
    monthlySubtotal: preview.renewedMonthly,
    note: note || `Renewed at list prices: ₹${preview.currentMonthly.toLocaleString('en-IN')} → ₹${preview.renewedMonthly.toLocaleString('en-IN')} a month.`,
    by
  });
  return { before: preview, lock };
}

/* ---------------------------------------- quotations ---------------------------------------- */

export const QUOTE_STATUSES = ['draft', 'sent', 'accepted', 'rejected', 'expired'] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];
export const QUOTE_STATUS_LABEL: Record<QuoteStatus, string> = { draft: 'Draft', sent: 'Sent', accepted: 'Accepted', rejected: 'Rejected', expired: 'Expired' };

/** May a quotation move from one status to another? Accepted and rejected are final. Pure. */
export function canMoveQuote(from: QuoteStatus, to: QuoteStatus): boolean {
  if (from === to) return false;
  if (from === 'draft') return to === 'sent' || to === 'expired';
  if (from === 'sent') return to === 'accepted' || to === 'rejected' || to === 'expired';
  if (from === 'expired') return to === 'draft';
  return false;
}

export interface QuoteInput {
  organizationId: string | null;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  planId: string;
  cycle: BillingCycle;
  employees: number;
  addOnKeys: string[];
  negotiated: NegotiatedTerms;
  services: RecurringService[];
  oneTime: OneTimeCharge[];
  discount: PriceDiscount | null;
  validUntil: string | null;
  notes: string;
}

const money = (v: unknown, label: string): number | null => {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 100_000_000) throw new PricingInputError(`${label}: enter an amount of 0 or more.`);
  return Math.round(n * 100) / 100;
};

/** Validates the quotation builder. Prices typed here are the platform team's agreed prices. Pure. */
export function parseQuoteInput(raw: Record<string, unknown>): QuoteInput {
  const s = (k: string, max: number) => (typeof raw[k] === 'string' ? (raw[k] as string).trim().slice(0, max) : '');
  const customerName = s('customerName', 200);
  if (!customerName) throw new PricingInputError('Customer name is required.');
  const customerEmail = s('customerEmail', 255);
  if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) throw new PricingInputError('Customer email is not valid.');
  const organizationId = s('organizationId', 36) || null;
  if (organizationId && !/^[0-9a-f-]{36}$/i.test(organizationId)) throw new PricingInputError('Organization is not valid.');
  const planId = s('planId', 40);
  if (!planId) throw new PricingInputError('Pick a plan.');
  const employees = Number(raw.employees);
  if (!Number.isInteger(employees) || employees < 1 || employees > 1_000_000) throw new PricingInputError('Employees: a whole number, 1 or more.');
  const n = (raw.negotiated && typeof raw.negotiated === 'object' ? raw.negotiated : {}) as Record<string, unknown>;
  const included = n.includedEmployees === '' || n.includedEmployees === null || n.includedEmployees === undefined ? null : Number(n.includedEmployees);
  if (included !== null && (!Number.isInteger(included) || included < 0)) throw new PricingInputError('Included employees: a whole number.');
  const multiplier = n.multiplier === '' || n.multiplier === null || n.multiplier === undefined ? null : Number(n.multiplier);
  if (multiplier !== null && (!Number.isFinite(multiplier) || multiplier <= 0 || multiplier > 100)) throw new PricingInputError('Add-on multiplier: more than 0.');
  const addOnPrices: Record<string, number> = {};
  const rawPrices = (n.addOnPrices && typeof n.addOnPrices === 'object' ? n.addOnPrices : {}) as Record<string, unknown>;
  for (const [k, v] of Object.entries(rawPrices)) {
    const p = money(v, 'Agreed add-on price');
    if (p !== null) addOnPrices[k.slice(0, 80)] = p;
  }
  const lines = (key: string, label: string) =>
    (Array.isArray(raw[key]) ? (raw[key] as unknown[]) : []).slice(0, 30).flatMap((value, i) => {
      const l = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
      const description = typeof l.description === 'string' ? l.description.trim().slice(0, 300) : '';
      const amount = money(l.amount, `${label} ${i + 1}`);
      if (!description && !amount) return [];
      if (!description) throw new PricingInputError(`${label} ${i + 1}: describe it.`);
      if (!amount) throw new PricingInputError(`${label} ${i + 1}: enter its amount.`);
      return [{ key: `${key}-${i + 1}`, description, amount }];
    });
  let discount: PriceDiscount | null = null;
  if (raw.discount && typeof raw.discount === 'object') {
    const d = raw.discount as Record<string, unknown>;
    const value = money(d.value, 'Discount');
    if (value) {
      const type = d.type === 'amount' ? 'amount' : 'percent';
      if (type === 'percent' && value > 100) throw new PricingInputError('Discount: at most 100%.');
      discount = { type, value };
    }
  }
  const validUntil = s('validUntil', 10) || null;
  if (validUntil && !/^\d{4}-\d{2}-\d{2}$/.test(validUntil)) throw new PricingInputError('Valid until: a date.');
  const keys = Array.isArray(raw.addOns) ? raw.addOns : [];
  return {
    organizationId,
    customerName,
    customerEmail,
    customerPhone: s('customerPhone', 40),
    planId,
    cycle: raw.cycle === 'yearly' ? 'yearly' : 'monthly',
    employees,
    addOnKeys: [...new Set(keys.filter((k): k is string => typeof k === 'string').map((k) => k.slice(0, 80)))].slice(0, 60),
    negotiated: {
      planPrice: money(n.planPrice, 'Agreed plan price'),
      includedEmployees: included,
      extraEmployeePrice: money(n.extraEmployeePrice, 'Agreed price per extra employee'),
      multiplier,
      addOnPrices
    },
    services: lines('services', 'Recurring service').map((l) => ({ ...l, lineKind: 'other' })),
    oneTime: lines('oneTime', 'One-time charge'),
    discount,
    validUntil,
    notes: s('notes', 2000)
  };
}

/** Prices a quotation with the one calculator. Throws PricingInputError for an unknown plan or add-on. */
export function priceQuote(catalog: PricingCatalog, input: QuoteInput): SubscriptionPrice {
  const plan = catalog.plans.find((p) => p.id === input.planId && !p.archived_at);
  if (!plan) throw new PricingInputError('Pick an existing plan.');
  const byKey = new Map(catalog.addOns.filter((a) => a.active).map((a) => [a.key, a]));
  const missing = input.addOnKeys.find((k) => !byKey.has(k));
  if (missing) throw new PricingInputError('One of the selected add-ons is not offered.');
  return calculateSubscription({
    plan: pricePlanOf(plan),
    employees: input.employees,
    addOns: input.addOnKeys.map((k) => addOnForPricing(byKey.get(k)!)),
    services: input.services,
    oneTime: input.oneTime,
    discount: input.discount,
    negotiated: input.negotiated,
    cycle: input.cycle,
    rules: catalog.rules,
    gstRate: catalog.gstRate
  });
}

export interface QuoteRow {
  id: string;
  number: string;
  organization_id: string | null;
  organization_name?: string | null;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  status: QuoteStatus;
  plan_id: string;
  cycle: BillingCycle;
  employees: number;
  input: QuoteInput;
  breakdown: SubscriptionPrice;
  monthly_subtotal: number;
  discount_total: number;
  gst_rate: number;
  gst_amount: number;
  total: number;
  valid_until: string | null;
  notes: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  decided_by: string | null;
  decided_at: string | null;
}

function normalizeQuote(r: QuoteRow): QuoteRow {
  const n = (v: unknown) => Number(v) || 0;
  return { ...r, monthly_subtotal: n(r.monthly_subtotal), discount_total: n(r.discount_total), gst_rate: n(r.gst_rate), gst_amount: n(r.gst_amount), total: n(r.total) };
}

export async function createQuote(input: QuoteInput, price: SubscriptionPrice, by: string): Promise<QuoteRow> {
  return billingTransaction(async (t) => {
    const number = await allocateDocumentNumber(t, 'platform_quotations', 'number', 'MIQ-Q');
    const [row] = await select<QuoteRow>(
      `INSERT INTO platform_quotations (number, organization_id, customer_name, customer_email, customer_phone, plan_id, cycle, employees, input, breakdown,
         monthly_subtotal, discount_total, gst_rate, gst_amount, total, valid_until, notes, created_by)
       VALUES (:number, :orgId, :name, :email, :phone, :planId, :cycle, :employees, CAST(:input AS jsonb), CAST(:breakdown AS jsonb),
         :monthly, :discount, :gstRate, :gst, :total, :validUntil, :notes, :by)
       RETURNING *`,
      {
        number,
        orgId: input.organizationId,
        name: input.customerName,
        email: input.customerEmail,
        phone: input.customerPhone,
        planId: input.planId,
        cycle: input.cycle,
        employees: input.employees,
        input: JSON.stringify(input),
        breakdown: JSON.stringify(price),
        monthly: fromPaise(price.monthlySubtotalPaise),
        discount: fromPaise(price.due.discountPaise),
        gstRate: price.gstRate,
        gst: fromPaise(price.due.gstPaise),
        total: fromPaise(price.due.totalPaise),
        validUntil: input.validUntil,
        notes: input.notes,
        by: by.slice(0, 255)
      },
      t
    );
    return normalizeQuote(row);
  });
}

export async function listQuotes(): Promise<QuoteRow[]> {
  try {
    const rows = await select<QuoteRow>(
      `SELECT q.*, o.name AS organization_name FROM platform_quotations q LEFT JOIN organizations o ON o.id = q.organization_id ORDER BY q.created_at DESC LIMIT 500`
    );
    return rows.map(normalizeQuote);
  } catch {
    return [];
  }
}

export async function findQuote(id: string): Promise<QuoteRow | null> {
  const [row] = await select<QuoteRow>(
    'SELECT q.*, o.name AS organization_name FROM platform_quotations q LEFT JOIN organizations o ON o.id = q.organization_id WHERE q.id = :id',
    { id }
  );
  return row ? normalizeQuote(row) : null;
}

export async function setQuoteStatus(id: string, status: QuoteStatus, by: string): Promise<void> {
  const final = status === 'accepted' || status === 'rejected';
  await exec(
    `UPDATE platform_quotations SET status = :status, updated_at = NOW(),
       decided_by = CASE WHEN :final THEN :by ELSE decided_by END,
       decided_at = CASE WHEN :final THEN NOW() ELSE decided_at END
     WHERE id = :id`,
    { id, status, by: by.slice(0, 255), final }
  );
}
