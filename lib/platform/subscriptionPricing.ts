import type { ModuleKey } from '../plans';

// THE subscription price calculator — pure, safe in client and server code.
//
// One function decides what a subscription costs: calculateSubscription().
// (Module-based subscriptions are added up in lib/platform/modulePricing.ts,
// which uses the money, yearly and GST functions from here.) The
// Platform's enterprise quotations, the organization bill behind every
// subscription invoice (lib/platform/pricingShared.ts orgMonthlyBill) and
// renewals all call it — no other code adds up a subscription price.
//
//   additional employees = MAX(0, active billable employees − included)
//   employee charge      = additional employees × additional employee rate
//   add-on charge        = Σ base add-on price × the employee multiplier
//                          (only add-ons NOT already in the plan, each once)
//   monthly subtotal     = plan + employee charge + add-ons + recurring
//                          services − discounts
//   monthly payable      = monthly subtotal + GST
//   annual subtotal      = monthly subtotal × 12
//   annual payable       = annual subtotal − annual discount + GST
//
// All money is worked in integer PAISE so nothing drifts: ₹799 × 1.5 is
// 119 850 paise exactly. Discounts come off before GST, and GST is worked out
// once, on the final taxable amount. Prices are never taken from a browser:
// callers pass selections, and the server looks up the prices.

/* ------------------------------------ money ------------------------------------ */

/** ₹ → paise, rounded to the nearest paisa. */
export const toPaise = (rupees: number): number => (Number.isFinite(rupees) ? Math.round(rupees * 100) : 0);
/** paise → ₹. */
export const fromPaise = (paise: number): number => paise / 100;
/** ₹ amount rounded to the paisa (for values that must be stored as numeric(12,2)). */
export const roundRupees = (rupees: number): number => fromPaise(toPaise(rupees));

/** "₹14,444.50" / "₹6,749" — whole rupees drop the paise. */
export function formatRupees(rupees: number | null): string {
  if (rupees === null) return 'Custom';
  const whole = Math.abs(rupees % 1) < 0.005;
  return `₹${rupees.toLocaleString('en-IN', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}

/* ------------------------------------ rules ------------------------------------ */

export type BillingCycle = 'monthly' | 'yearly';
export const BILLING_CYCLES: BillingCycle[] = ['monthly', 'yearly'];

/** Add-ons cost `multiplier` × their base price for organizations of up to `upTo` employees. */
export interface MultiplierTier {
  upTo: number;
  multiplier: number;
}

/** The commercial rules edited in Platform → Plans → Billing rules (platform_settings 'subscription_pricing'). */
export interface PricingRules {
  /** Ascending by upTo. Above the last tier = custom quotation. */
  tiers: MultiplierTier[];
  /** % off the annual subtotal when paying yearly. */
  annualDiscountPct: number;
}

export const PRICING_RULES_KEY = 'subscription_pricing';

export const DEFAULT_PRICING_RULES: PricingRules = {
  tiers: [
    { upTo: 50, multiplier: 1 },
    { upTo: 100, multiplier: 1.5 },
    { upTo: 150, multiplier: 2 },
    { upTo: 300, multiplier: 3 }
  ],
  annualDiscountPct: 10
};

/**
 * List price of each feature sold as an add-on, ₹ per month before the
 * employee multiplier. Defaults only: Platform → Plans → Add-ons overrides
 * them (platform_settings 'addon_catalog', features[key].priceMonthly). A
 * feature with no price here and none saved is in every plan and is not sold
 * on its own until a price is set.
 */
export const DEFAULT_FEATURE_PRICES: Partial<Record<ModuleKey, number>> = {
  metaLeads: 799,
  partnerPortal: 999,
  tms: 999,
  fieldOps: 699,
  support: 799,
  performanceReview: 699,
  expenses: 599,
  accounts: 1499,
  marketingRequests: 499,
  festivalCampaigns: 499,
  analytics: 999,
  customModules: 1499,
  auditLog: 499
};

/** Features whose list price is a starting price ("₹1,499 onwards"): the final price is quoted. */
export const PRICE_FROM_FEATURES: readonly ModuleKey[] = ['customModules'];

/**
 * Custom plan on /pricing: one everyday feature per department is free
 * (Sales, Projects, HR). The other features that have no price of their own
 * cost the cheapest feature price, and turn free once the paid features
 * reach the cheapest plan's monthly price.
 */
export const CUSTOM_PLAN_FREE_FEATURES: readonly ModuleKey[] = ['leads', 'projects', 'attendance'];

export interface TierResult {
  /** null = above the last tier: needs a custom quotation. */
  multiplier: number | null;
  /** "1–50 employees", "Above 300 employees". */
  label: string;
}

/** The add-on multiplier for an organization of `employees` people. Pure. */
export function tierMultiplier(tiers: readonly MultiplierTier[], employees: number): TierResult {
  const n = Math.max(0, Math.floor(employees));
  let from = 1;
  for (const t of tiers) {
    if (n <= t.upTo) return { multiplier: t.multiplier, label: `${from.toLocaleString('en-IN')}–${t.upTo.toLocaleString('en-IN')} employees` };
    from = t.upTo + 1;
  }
  const last = tiers[tiers.length - 1];
  return { multiplier: null, label: last ? `Above ${last.upTo.toLocaleString('en-IN')} employees` : 'Any size' };
}

export type RulesValidation = { ok: true; rules: PricingRules } | { ok: false; error: string };

/** A plan's yearly list price: 12 months less the annual discount, to the paisa. null when quoted. Pure. */
export function yearlyListPrice(priceMonthly: number | null, annualDiscountPct: number): number | null {
  if (priceMonthly === null) return null;
  return fromPaise(cycleCharges(toPaise(priceMonthly), 'yearly', annualDiscountPct).taxablePaise);
}

/** Validates the Billing rules form. Numeric strings accepted. Pure. */
export function validatePricingRules(input: unknown): RulesValidation {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : null;
  if (!src) return { ok: false, error: 'Send the billing rules as an object.' };
  const rawTiers = Array.isArray(src.tiers) ? src.tiers : null;
  if (!rawTiers || !rawTiers.length) return { ok: false, error: 'Add at least one employee tier.' };
  if (rawTiers.length > 12) return { ok: false, error: 'At most 12 employee tiers.' };
  const tiers: MultiplierTier[] = [];
  for (const [i, raw] of rawTiers.entries()) {
    const t = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const upTo = Number(t.upTo);
    const multiplier = Number(t.multiplier);
    if (!Number.isInteger(upTo) || upTo < 1 || upTo > 1_000_000) return { ok: false, error: `Tier ${i + 1}: “up to” must be a whole number of employees, 1 or more.` };
    if (!Number.isFinite(multiplier) || multiplier <= 0 || multiplier > 100) return { ok: false, error: `Tier ${i + 1}: the multiplier must be more than 0 (at most 100).` };
    if (tiers.length && upTo <= tiers[tiers.length - 1].upTo) return { ok: false, error: `Tier ${i + 1}: each tier must go higher than the one before it.` };
    tiers.push({ upTo, multiplier: Math.round(multiplier * 1000) / 1000 });
  }
  const pct = src.annualDiscountPct === '' || src.annualDiscountPct === undefined ? 0 : Number(src.annualDiscountPct);
  if (!Number.isFinite(pct) || pct < 0 || pct > 90) return { ok: false, error: 'Annual discount: 0–90%.' };
  return { ok: true, rules: { tiers, annualDiscountPct: Math.round(pct * 100) / 100 } };
}

/** Stored value, or the defaults when it is missing or invalid. Pure. */
export function mergePricingRules(stored: unknown): PricingRules {
  const r = validatePricingRules(stored);
  return r.ok ? r.rules : { tiers: DEFAULT_PRICING_RULES.tiers.map((t) => ({ ...t })), annualDiscountPct: DEFAULT_PRICING_RULES.annualDiscountPct };
}

/* ---------------------------------- the calculator ---------------------------------- */

export interface PricePlan {
  id: string;
  name: string;
  /** ₹ per month. null = quoted (Enterprise) — give `negotiated.planPrice`. */
  priceMonthly: number | null;
  /** null = unlimited. */
  includedEmployees: number | null;
  /** ₹ per employee above the included number, per month. null = not offered. */
  extraEmployeePrice: number | null;
  /** Features the plan includes: never charged again as add-ons. */
  modules: readonly string[];
}

/**
 * How an add-on's price grows with the organization:
 *   tiered       base × the employee multiplier (feature add-ons)
 *   flat         the same every month (older add-ons, Module Master list prices)
 *   perEmployee  base × active billable employees
 */
export type AddOnScaling = 'tiered' | 'flat' | 'perEmployee';

export interface PriceAddOn {
  key: string;
  name: string;
  /** ₹ per month (per employee when perEmployee), before scaling. */
  basePrice: number;
  scaling: AddOnScaling;
  /** The module it unlocks — skipped when the plan already has it. Defaults to key. */
  moduleKey?: string | null;
  /** The list price is a starting price: flags the quote for review. */
  priceFrom?: boolean;
}

/** Something billed every month that isn't the plan or an add-on (support, a module grant, infrastructure…). */
export interface RecurringService {
  key: string;
  description: string;
  /** ₹ per month. */
  amount: number;
  /** Invoice line kind (lib/platform/invoiceRules.ts LINE_KINDS). Default 'other'. */
  lineKind?: string;
}

/** Charged once (setup, integration, data migration…). Never part of the monthly or annual subtotal. */
export interface OneTimeCharge {
  key: string;
  description: string;
  amount: number;
}

export interface PriceDiscount {
  type: 'percent' | 'amount';
  /** % of the monthly amount, or ₹ per month. */
  value: number;
  label?: string;
}

/** Enterprise: agreed numbers that replace the list ones. */
export interface NegotiatedTerms {
  planPrice?: number | null;
  includedEmployees?: number | null;
  extraEmployeePrice?: number | null;
  /** Used when the employee count is above the last tier. */
  multiplier?: number | null;
  /** Agreed add-on prices, ₹ per month before scaling, by add-on key. */
  addOnPrices?: Readonly<Record<string, number>>;
}

export interface SubscriptionPriceInput {
  plan: PricePlan;
  /** Active billable employees. */
  employees: number;
  addOns?: readonly PriceAddOn[];
  services?: readonly RecurringService[];
  oneTime?: readonly OneTimeCharge[];
  /** Taken off the monthly amount, before GST. */
  discount?: PriceDiscount | null;
  negotiated?: NegotiatedTerms | null;
  cycle: BillingCycle;
  rules: PricingRules;
  /** GST %, 0–28. */
  gstRate: number;
}

export type PriceLineKind = 'plan' | 'extra_employees' | 'addon' | 'service' | 'one_time';

export interface PriceLine {
  kind: PriceLineKind;
  key: string;
  description: string;
  /** Invoice line kind. */
  lineKind: string;
  quantity: number;
  unitPaise: number;
  amountPaise: number;
  /** Add-ons: price before scaling and the factor applied. */
  basePaise?: number;
  multiplier?: number;
  scaling?: AddOnScaling;
}

export interface SubscriptionPrice {
  cycle: BillingCycle;
  planId: string;
  planName: string;
  employees: number;
  includedEmployees: number | null;
  extraEmployees: number;
  extraEmployeeRatePaise: number;
  /** The add-on multiplier for this size; null when above the last tier and none was agreed. */
  multiplier: number | null;
  tierLabel: string;
  /** Monthly recurring lines: plan, extra employees, add-ons, services. */
  lines: PriceLine[];
  oneTimeLines: PriceLine[];
  /** Add-ons not charged, and why (in the plan, sent twice, unknown). */
  skipped: { key: string; reason: string }[];

  planPaise: number;
  overagePaise: number;
  /** Add-ons at base price. */
  addOnsBasePaise: number;
  /** Add-ons after scaling. */
  addOnsPaise: number;
  /** addOnsPaise − addOnsBasePaise: what the employee multiplier adds. */
  addOnScalingPaise: number;
  servicesPaise: number;
  /** Plan + overage + add-ons + services. */
  monthlyGrossPaise: number;
  monthlyDiscountPaise: number;
  /** Monthly gross − discount. */
  monthlySubtotalPaise: number;
  monthlyGstPaise: number;
  monthlyPayablePaise: number;

  annualSubtotalPaise: number;
  annualDiscountPct: number;
  annualDiscountPaise: number;
  annualTaxablePaise: number;
  annualGstPaise: number;
  annualPayablePaise: number;

  oneTimePaise: number;
  gstRate: number;
  /** For the chosen cycle: recurring (after every discount) + one-time charges, then GST once. */
  due: { recurringPaise: number; oneTimePaise: number; discountPaise: number; taxablePaise: number; gstPaise: number; totalPaise: number };

  /** The price can't be final without a person: why. */
  requiresQuote: boolean;
  quoteReasons: string[];
}

/** GST on a taxable amount, to the paisa. Applied once per document. Pure. */
export function gstPaise(taxablePaise: number, rate: number): number {
  return Math.round((Math.max(0, taxablePaise) * Math.max(0, rate)) / 100);
}

/** The discount on a monthly amount, never more than it. Pure. */
export function discountPaise(monthlyPaise: number, discount: PriceDiscount | null | undefined): number {
  if (!discount || !(discount.value > 0) || monthlyPaise <= 0) return 0;
  const raw = discount.type === 'percent' ? Math.round((monthlyPaise * Math.min(100, discount.value)) / 100) : toPaise(discount.value);
  return Math.min(monthlyPaise, Math.max(0, raw));
}

export interface CycleCharges {
  months: number;
  /** Monthly subtotal × months, after the negotiated discount. */
  subtotalPaise: number;
  annualDiscountPaise: number;
  /** subtotal − annual discount: what GST is charged on (before one-time charges). */
  taxablePaise: number;
}

/**
 * A monthly subtotal over a billing cycle: 1 month, or 12 less the annual
 * discount. Used by calculateSubscription and by yearly invoices, so a
 * quoted yearly price and the invoice always agree. Pure.
 */
export function cycleCharges(monthlySubtotalPaise: number, cycle: BillingCycle, annualDiscountPct: number): CycleCharges {
  if (cycle === 'monthly') return { months: 1, subtotalPaise: monthlySubtotalPaise, annualDiscountPaise: 0, taxablePaise: monthlySubtotalPaise };
  const subtotalPaise = monthlySubtotalPaise * 12;
  const annualDiscountPaise = Math.round((subtotalPaise * Math.max(0, Math.min(90, annualDiscountPct))) / 100);
  return { months: 12, subtotalPaise, annualDiscountPaise, taxablePaise: subtotalPaise - annualDiscountPaise };
}

const num = (v: unknown, fallback: number | null): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback);

/** What a subscription costs. Pure — see the header of this file. */
export function calculateSubscription(input: SubscriptionPriceInput): SubscriptionPrice {
  const { plan, rules } = input;
  const neg = input.negotiated ?? {};
  const employees = Math.max(0, Math.floor(Number(input.employees) || 0));
  const reasons: string[] = [];

  // ---- plan ----
  const planPrice = num(neg.planPrice, plan.priceMonthly);
  if (planPrice === null) reasons.push(`${plan.name} is priced per customer: enter the agreed plan price.`);
  const included = neg.includedEmployees !== undefined && neg.includedEmployees !== null ? Math.max(0, Math.floor(neg.includedEmployees)) : plan.includedEmployees;
  const extraRate = num(neg.extraEmployeePrice, plan.extraEmployeePrice) ?? 0;
  const planPaise = toPaise(planPrice ?? 0);
  const lines: PriceLine[] = [];
  if (planPrice !== null) {
    lines.push({ kind: 'plan', key: 'plan', lineKind: 'plan', description: `${plan.name} plan${included !== null ? ` (${included.toLocaleString('en-IN')} employees included)` : ''}`, quantity: 1, unitPaise: planPaise, amountPaise: planPaise });
  }

  // ---- employees above the plan ----
  const extraEmployees = included === null ? 0 : Math.max(0, employees - included);
  const extraRatePaise = toPaise(extraRate);
  const overagePaise = extraEmployees * extraRatePaise;
  if (extraEmployees > 0) {
    if (plan.extraEmployeePrice === null && (neg.extraEmployeePrice === undefined || neg.extraEmployeePrice === null)) {
      reasons.push(`${extraEmployees} employees above the ${included} included, and the plan has no price per extra employee.`);
    }
    if (extraRatePaise > 0) {
      lines.push({ kind: 'extra_employees', key: 'extra-employees', lineKind: 'extra_employees', description: `Additional employees (${employees} − ${included} included)`, quantity: extraEmployees, unitPaise: extraRatePaise, amountPaise: overagePaise });
    }
  }

  // ---- add-ons: never one already in the plan, never one twice ----
  const tier = tierMultiplier(rules.tiers, employees);
  const multiplier = tier.multiplier ?? num(neg.multiplier, null);
  const inPlan = new Set(plan.modules);
  const seen = new Set<string>();
  const skipped: { key: string; reason: string }[] = [];
  let addOnsBasePaise = 0;
  let addOnsPaise = 0;
  let needsMultiplier = false;
  for (const a of input.addOns ?? []) {
    const moduleKey = a.moduleKey === undefined ? a.key : a.moduleKey;
    if (seen.has(a.key) || (moduleKey && seen.has(`module:${moduleKey}`))) {
      skipped.push({ key: a.key, reason: 'Selected more than once — charged once.' });
      continue;
    }
    if (moduleKey && inPlan.has(moduleKey)) {
      skipped.push({ key: a.key, reason: `Already included in ${plan.name}.` });
      continue;
    }
    seen.add(a.key);
    if (moduleKey) seen.add(`module:${moduleKey}`);
    const agreed = neg.addOnPrices?.[a.key];
    const base = num(agreed, num(a.basePrice, 0)) ?? 0;
    const basePaise = toPaise(base);
    let factor = 1;
    let quantity = 1;
    if (a.scaling === 'tiered') {
      if (multiplier === null) needsMultiplier = true;
      factor = multiplier ?? 1;
    } else if (a.scaling === 'perEmployee') {
      quantity = employees;
    }
    const unitPaise = Math.round(basePaise * factor);
    const amountPaise = unitPaise * quantity;
    addOnsBasePaise += basePaise * quantity;
    addOnsPaise += amountPaise;
    if (a.priceFrom && agreed === undefined) reasons.push(`${a.name} is priced from ${formatRupees(base)} — confirm the final price in a quotation.`);
    const how = a.scaling === 'tiered' && factor !== 1 ? ` (${formatRupees(base)} × ${factor})` : a.scaling === 'perEmployee' ? ` (${formatRupees(base)} × ${employees} employees)` : '';
    lines.push({ kind: 'addon', key: a.key, lineKind: 'addon', description: `Add-on: ${a.name}${how}`, quantity, unitPaise, amountPaise, basePaise, multiplier: factor, scaling: a.scaling });
  }
  if (needsMultiplier) reasons.push(`${tier.label}: add-on pricing is by custom quotation — enter the agreed multiplier.`);

  // ---- recurring services ----
  let servicesPaise = 0;
  for (const s of input.services ?? []) {
    const p = toPaise(Math.max(0, s.amount));
    if (p <= 0) continue;
    servicesPaise += p;
    lines.push({ kind: 'service', key: s.key, lineKind: s.lineKind || 'other', description: s.description, quantity: 1, unitPaise: p, amountPaise: p });
  }

  // ---- discount, then cycle, then GST once ----
  const monthlyGrossPaise = planPaise + overagePaise + addOnsPaise + servicesPaise;
  const monthlyDiscountPaise = discountPaise(monthlyGrossPaise, input.discount);
  const monthlySubtotalPaise = monthlyGrossPaise - monthlyDiscountPaise;
  const gstRate = Math.max(0, Math.min(28, Number(input.gstRate) || 0));
  const monthlyGst = gstPaise(monthlySubtotalPaise, gstRate);
  const yearly = cycleCharges(monthlySubtotalPaise, 'yearly', rules.annualDiscountPct);
  const annualGst = gstPaise(yearly.taxablePaise, gstRate);

  const oneTimeLines: PriceLine[] = [];
  let oneTimePaise = 0;
  for (const c of input.oneTime ?? []) {
    const p = toPaise(Math.max(0, c.amount));
    if (p <= 0) continue;
    oneTimePaise += p;
    oneTimeLines.push({ kind: 'one_time', key: c.key, lineKind: 'other', description: c.description, quantity: 1, unitPaise: p, amountPaise: p });
  }

  const chosen = input.cycle === 'yearly' ? yearly : cycleCharges(monthlySubtotalPaise, 'monthly', 0);
  const dueTaxable = chosen.taxablePaise + oneTimePaise;
  const dueGst = gstPaise(dueTaxable, gstRate);
  const discountForCycle = monthlyDiscountPaise * chosen.months + chosen.annualDiscountPaise;

  return {
    cycle: input.cycle,
    planId: plan.id,
    planName: plan.name,
    employees,
    includedEmployees: included,
    extraEmployees,
    extraEmployeeRatePaise: extraRatePaise,
    multiplier,
    tierLabel: tier.label,
    lines,
    oneTimeLines,
    skipped,
    planPaise,
    overagePaise,
    addOnsBasePaise,
    addOnsPaise,
    addOnScalingPaise: addOnsPaise - addOnsBasePaise,
    servicesPaise,
    monthlyGrossPaise,
    monthlyDiscountPaise,
    monthlySubtotalPaise,
    monthlyGstPaise: monthlyGst,
    monthlyPayablePaise: monthlySubtotalPaise + monthlyGst,
    annualSubtotalPaise: yearly.subtotalPaise,
    annualDiscountPct: rules.annualDiscountPct,
    annualDiscountPaise: yearly.annualDiscountPaise,
    annualTaxablePaise: yearly.taxablePaise,
    annualGstPaise: annualGst,
    annualPayablePaise: yearly.taxablePaise + annualGst,
    oneTimePaise,
    gstRate,
    due: {
      recurringPaise: chosen.taxablePaise,
      oneTimePaise,
      discountPaise: discountForCycle,
      taxablePaise: dueTaxable,
      gstPaise: dueGst,
      totalPaise: dueTaxable + dueGst
    },
    requiresQuote: reasons.length > 0,
    quoteReasons: reasons
  };
}

/* ------------------------------ selections from a browser ------------------------------ */

/**
 * Reads what a browser may choose — a plan id, an employee count, a cycle and
 * add-on KEYS — and nothing else: prices sent with it are ignored, the
 * caller looks them up. Pure.
 */
export function parseQuoteSelection(raw: unknown): { planId: string; employees: number; cycle: BillingCycle; addOnKeys: string[] } | { error: string } {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const planId = typeof src.planId === 'string' ? src.planId.trim().slice(0, 40) : '';
  if (!planId) return { error: 'Pick a plan.' };
  const employees = Number(src.employees);
  if (!Number.isInteger(employees) || employees < 1 || employees > 100_000) return { error: 'Employees: a whole number from 1 to 1,00,000.' };
  const cycle: BillingCycle = src.cycle === 'yearly' ? 'yearly' : 'monthly';
  const keys = Array.isArray(src.addOns) ? src.addOns : [];
  const addOnKeys = [...new Set(keys.filter((k): k is string => typeof k === 'string').map((k) => k.slice(0, 80)))].slice(0, 60);
  return { planId, employees, cycle, addOnKeys };
}

/** A quote for JSON (rupees, not paise) — what the APIs return to a browser. Pure. */
export function priceToJson(p: SubscriptionPrice) {
  const r = fromPaise;
  const line = (l: PriceLine) => ({
    kind: l.kind,
    key: l.key,
    description: l.description,
    quantity: l.quantity,
    unit: r(l.unitPaise),
    amount: r(l.amountPaise),
    base: l.basePaise === undefined ? undefined : r(l.basePaise),
    multiplier: l.multiplier,
    scaling: l.scaling
  });
  return {
    cycle: p.cycle,
    planId: p.planId,
    planName: p.planName,
    employees: p.employees,
    includedEmployees: p.includedEmployees,
    extraEmployees: p.extraEmployees,
    extraEmployeeRate: r(p.extraEmployeeRatePaise),
    multiplier: p.multiplier,
    tierLabel: p.tierLabel,
    lines: p.lines.map(line),
    oneTimeLines: p.oneTimeLines.map(line),
    skipped: p.skipped,
    plan: r(p.planPaise),
    overage: r(p.overagePaise),
    addOnsBase: r(p.addOnsBasePaise),
    addOns: r(p.addOnsPaise),
    addOnScaling: r(p.addOnScalingPaise),
    services: r(p.servicesPaise),
    monthlyGross: r(p.monthlyGrossPaise),
    monthlyDiscount: r(p.monthlyDiscountPaise),
    monthlySubtotal: r(p.monthlySubtotalPaise),
    monthlyGst: r(p.monthlyGstPaise),
    monthlyPayable: r(p.monthlyPayablePaise),
    annualSubtotal: r(p.annualSubtotalPaise),
    annualDiscountPct: p.annualDiscountPct,
    annualDiscount: r(p.annualDiscountPaise),
    annualTaxable: r(p.annualTaxablePaise),
    annualGst: r(p.annualGstPaise),
    annualPayable: r(p.annualPayablePaise),
    oneTime: r(p.oneTimePaise),
    gstRate: p.gstRate,
    due: {
      recurring: r(p.due.recurringPaise),
      oneTime: r(p.due.oneTimePaise),
      discount: r(p.due.discountPaise),
      taxable: r(p.due.taxablePaise),
      gst: r(p.due.gstPaise),
      total: r(p.due.totalPaise)
    },
    requiresQuote: p.requiresQuote,
    quoteReasons: p.quoteReasons
  };
}

export type PriceJson = ReturnType<typeof priceToJson>;

/* -------------------------------------- price lock -------------------------------------- */

/**
 * The prices an organization agreed to, kept in organizations.profile.priceLock
 * when its plan is set or renewed. Its invoices use these, not today's list
 * prices, so changing a plan's price in the Platform never silently reprices
 * an existing customer — they move to the new prices only on renewal.
 */
export interface PriceLock {
  planId: string;
  priceMonthly: number | null;
  includedEmployees: number | null;
  extraEmployeePrice: number | null;
  tiers: MultiplierTier[];
  annualDiscountPct: number;
  lockedAt: string;
  lockedBy: string;
}

/** A lock of the plan's list prices and the current rules. Pure. */
export function lockPrices(plan: Pick<PricePlan, 'id' | 'priceMonthly' | 'includedEmployees' | 'extraEmployeePrice'>, rules: PricingRules, by: string, at = new Date()): PriceLock {
  return {
    planId: plan.id,
    priceMonthly: plan.priceMonthly,
    includedEmployees: plan.includedEmployees,
    extraEmployeePrice: plan.extraEmployeePrice,
    tiers: rules.tiers.map((t) => ({ ...t })),
    annualDiscountPct: rules.annualDiscountPct,
    lockedAt: at.toISOString(),
    lockedBy: by.slice(0, 255)
  };
}

/** Reads profile.priceLock safely (jsonb). Pure. */
export function readPriceLock(raw: unknown): PriceLock | null {
  const l = (raw && typeof raw === 'object' ? raw : null) as Record<string, unknown> | null;
  if (!l || typeof l.planId !== 'string' || !l.planId) return null;
  const money = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null);
  const users = l.includedEmployees === null || l.includedEmployees === undefined ? null : Math.max(0, Math.floor(Number(l.includedEmployees) || 0));
  const rules = mergePricingRules({ tiers: l.tiers, annualDiscountPct: l.annualDiscountPct });
  return {
    planId: l.planId,
    priceMonthly: money(l.priceMonthly),
    includedEmployees: users,
    extraEmployeePrice: money(l.extraEmployeePrice),
    tiers: rules.tiers,
    annualDiscountPct: rules.annualDiscountPct,
    lockedAt: typeof l.lockedAt === 'string' ? l.lockedAt : '',
    lockedBy: typeof l.lockedBy === 'string' ? l.lockedBy : ''
  };
}

/** Does the lock differ from the plan's list prices or the current rules? Pure. */
export function lockDiffers(lock: PriceLock, plan: Pick<PricePlan, 'priceMonthly' | 'includedEmployees' | 'extraEmployeePrice'>, rules: PricingRules): boolean {
  return (
    lock.priceMonthly !== plan.priceMonthly ||
    lock.includedEmployees !== plan.includedEmployees ||
    (lock.extraEmployeePrice ?? null) !== (plan.extraEmployeePrice ?? null) ||
    lock.annualDiscountPct !== rules.annualDiscountPct ||
    JSON.stringify(lock.tiers) !== JSON.stringify(rules.tiers)
  );
}

/** Reads a discount from a form or jsonb. null = none. Throws a message when invalid. Pure. */
export function parseDiscount(raw: unknown): PriceDiscount | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const d = (typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const type = d.type === 'amount' ? 'amount' : 'percent';
  if (d.value === '' || d.value === null || d.value === undefined) return null;
  const value = Number(d.value);
  if (!Number.isFinite(value) || value < 0) throw new Error('Discount must be 0 or more.');
  if (type === 'percent' && value > 100) throw new Error('Discount: at most 100%.');
  if (value === 0) return null;
  const label = typeof d.label === 'string' ? d.label.trim().slice(0, 120) : '';
  return { type, value: Math.round(value * 100) / 100, ...(label ? { label } : {}) };
}
