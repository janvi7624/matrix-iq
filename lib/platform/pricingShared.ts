import { ALL_MODULES, MODULE_GROUPS, type ModuleKey } from '../plans';
import {
  DEFAULT_FEATURE_PRICES,
  DEFAULT_PRICING_RULES,
  PRICE_FROM_FEATURES,
  calculateSubscription,
  fromPaise,
  readPriceLock,
  tierMultiplier,
  type AddOnScaling,
  type BillingCycle,
  type MultiplierTier,
  type PriceDiscount,
  type PriceLock,
  parseDiscount
} from './subscriptionPricing';

// Cost-based pricing — pure, safe in client and server code.
//
// What one organization costs us each month — three simple parts, no fixed
// cost shared out over a guessed number of customers:
//
//   cost  = Σ cost of each feature  (its development, maintenance and running)
//         + employees × cost per employee  (server, data, email, support)
//         + storage GB × cost per GB
//   price = cost × (1 + margin%)  — rounded up
//
// Development is covered by the features: a plan with more features carries
// more of it. The model is edited in Platform → Plans → Pricing model; the
// numbers are stored in platform_settings ('pricing_model', lib/platform/pricing.ts).

export interface PricingModel {
  /** Margin added on top of the cost, %. 100 = double the cost. */
  marginPct: number;
  /** Cost of one employee, ₹ per month (server, data, email, support). */
  perEmployeeInr: number;
  /** Cost of one feature for one organization, ₹ per month (development, maintenance, running) — for every feature without its own figure. */
  featureMonthlyInr: number;
  /** A feature's own cost, ₹ per month. */
  featureCosts: Partial<Record<ModuleKey, number>>;
  /** File storage, ₹ per GB per month. */
  storagePerGbInr: number;
  /** Storage counted when a plan has no storage limit of its own, GB. */
  storageGb: number;
  /** A yearly price is the monthly price × this many months (10.8 = 12 less the 10% annual discount). */
  yearlyMonths: number;
  /** Prices are rounded UP to a multiple of this, ₹ (0 = to the paisa). */
  roundTo: number;
}

// Defaults (December 2026). Development & maintenance ≈ ₹20,000 a month spread
// over ~10 organizations × 19 features ≈ ₹100 per feature. Server, backups,
// domain (~₹1,900) + support + data and email ≈ ₹10 per employee. S3 file
// storage ≈ ₹2 per GB. Replace them with real figures as they are known.
export const DEFAULT_PRICING_MODEL: PricingModel = {
  marginPct: 100,
  perEmployeeInr: 10,
  featureMonthlyInr: 100,
  featureCosts: {},
  storagePerGbInr: 2,
  storageGb: 10,
  // 12 months less the default 10% annual discount (Billing rules).
  yearlyMonths: 10.8,
  // Whole rupees only, so the price stays at the margin (100% = exactly double).
  roundTo: 1
};

/** The smallest plan we price: 3 features, 15 employees, 10 GB. */
export const SMALLEST_PLAN = { features: 3, employees: 15, storageGb: 10 } as const;

const MODULE_KEYS = new Set<string>(ALL_MODULES.map((m) => m.key));
const MAX = 10_000_000;

export const roundUp = (n: number, step: number) => {
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (step > 0) return Math.ceil(n / step - 1e-9) * step;
  return Math.ceil(n * 100 - 1e-9) / 100;
};

const multiplier = (m: PricingModel) => 1 + m.marginPct / 100;

/** One feature's cost per organization per month, ₹. */
export function featureCost(model: PricingModel, key: ModuleKey): number {
  const own = model.featureCosts[key];
  return typeof own === 'number' && Number.isFinite(own) && own >= 0 ? own : model.featureMonthlyInr;
}

export interface PriceQuote {
  employees: number;
  features: number;
  storageGb: number;
  featureCost: number;
  employeeCost: number;
  storageCost: number;
  /** Cost to serve, ₹ per month. */
  maxCost: number;
  /** maxCost × (1 + margin), rounded up. */
  priceMonthly: number;
  priceYearly: number;
  /** Price of one more employee per month (their cost with margin), to the rupee. */
  extraEmployeePrice: number;
  /** Each feature and its cost. */
  lines: { key: ModuleKey; name: string; cost: number }[];
}

const NAMES = new Map(ALL_MODULES.map((m) => [m.key, m.name]));

/** Cost-based price for `employees` people using `modules` with `storageGb` of files. Pure. */
export function quotePrice(model: PricingModel, input: { employees: number; modules: readonly ModuleKey[]; storageGb?: number | null }): PriceQuote {
  const employees = Math.max(0, Math.floor(Number(input.employees) || 0));
  const storageGb = typeof input.storageGb === 'number' && Number.isFinite(input.storageGb) && input.storageGb >= 0 ? input.storageGb : model.storageGb;
  const modules = [...new Set(input.modules)].filter((k) => MODULE_KEYS.has(k));
  const lines = modules.map((key) => ({ key, name: NAMES.get(key) || key, cost: featureCost(model, key) }));
  const featureTotal = lines.reduce((n, l) => n + l.cost, 0);
  const employeeCost = employees * model.perEmployeeInr;
  const storageCost = storageGb * model.storagePerGbInr;
  const maxCost = Math.round((featureTotal + employeeCost + storageCost) * 100) / 100;
  const priceMonthly = roundUp(maxCost * multiplier(model), model.roundTo);
  return {
    employees,
    features: modules.length,
    storageGb,
    featureCost: featureTotal,
    employeeCost,
    storageCost,
    maxCost,
    priceMonthly,
    priceYearly: roundUp(priceMonthly * model.yearlyMonths, model.roundTo),
    extraEmployeePrice: roundUp(model.perEmployeeInr * multiplier(model), 1),
    lines
  };
}

/** Margin of a price over a cost, % of the cost (100 = price is double the cost). null when there is no cost. */
export function marginOnCost(price: number, cost: number): number | null {
  return cost > 0 ? ((price - cost) / cost) * 100 : null;
}

export type PricingValidation = { ok: true; model: PricingModel } | { ok: false; errors: Record<string, string> };

/** Validates the pricing model form. Numeric strings accepted. Pure. */
export function validatePricingModel(input: unknown): PricingValidation {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : null;
  if (!src) return { ok: false, errors: { _: 'Send the pricing model as an object.' } };
  const errors: Record<string, string> = {};
  const num = (key: Exclude<keyof PricingModel, 'featureCosts'>, label: string, min: number, max: number): number => {
    const raw = src[key];
    const v = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
    if (!Number.isFinite(v)) errors[key] = `${label} must be a number.`;
    else if (v < min || v > max) errors[key] = `${label} must be between ${min} and ${max.toLocaleString('en-IN')}.`;
    return Number.isFinite(v) ? v : DEFAULT_PRICING_MODEL[key];
  };
  const model: PricingModel = {
    marginPct: num('marginPct', 'Margin', 0, 1000),
    perEmployeeInr: num('perEmployeeInr', 'Cost per employee', 0, MAX),
    featureMonthlyInr: num('featureMonthlyInr', 'Cost per feature', 0, MAX),
    featureCosts: {},
    storagePerGbInr: num('storagePerGbInr', 'Storage cost per GB', 0, MAX),
    storageGb: num('storageGb', 'Storage', 0, 1_000_000),
    yearlyMonths: num('yearlyMonths', 'Months charged for a year', 1, 12),
    roundTo: num('roundTo', 'Round prices to', 0, 100_000)
  };
  const fc = src.featureCosts && typeof src.featureCosts === 'object' ? (src.featureCosts as Record<string, unknown>) : {};
  for (const [key, raw] of Object.entries(fc)) {
    if (!MODULE_KEYS.has(key) || raw === '' || raw === null || raw === undefined) continue;
    const v = Number(raw);
    if (!Number.isFinite(v) || v < 0 || v > MAX) errors[`featureCosts.${key}`] = `${NAMES.get(key as ModuleKey) || key}: enter a cost of 0 or more.`;
    else model.featureCosts[key as ModuleKey] = v;
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, model };
}

/**
 * Stored value over the defaults; anything invalid keeps its default. A model
 * saved before the per-feature cost (it has no featureMonthlyInr) meant
 * something else by its numbers, so it gives way to the defaults. Pure.
 */
export function mergePricingModel(stored: unknown): PricingModel {
  const fresh = (): PricingModel => ({ ...DEFAULT_PRICING_MODEL, featureCosts: {} });
  if (!stored || typeof stored !== 'object' || !('featureMonthlyInr' in stored)) return fresh();
  const r = validatePricingModel({ ...fresh(), ...(stored as Record<string, unknown>) });
  return r.ok ? r.model : fresh();
}

/* ------------------------------ organization bill ------------------------------ */

/** A feature an organization pays for on top of its plan, at the price agreed when it was added. */
export interface OrgAddOn {
  /**
   * A feature's key (e.g. 'expenses'), 'custom:<id>' for an add-on from the
   * catalog, or 'module:<key>' for a Module Master module sold at its list price.
   */
  key: string;
  /**
   * The agreed price, ₹ per month. For a 'tiered' add-on it is the BASE price,
   * multiplied by the organization's employee multiplier on each bill; for
   * 'perEmployee' it is per employee. Missing scaling = flat (every add-on
   * agreed before tiered pricing keeps exactly the price it was sold at).
   */
  priceMonthly: number;
  scaling?: AddOnScaling;
}

/** An add-on as billed this month: the agreed price after scaling. */
export interface BilledAddOn extends OrgAddOn {
  /** ₹ per month after scaling. */
  amount: number;
  multiplier: number;
}

/** A plan made for one organization (profile.plan = 'custom'). */
export interface OrgCustomPlan {
  employees: number;
  modules: ModuleKey[];
  priceMonthly: number;
  /** Price of each employee above `employees`, per month (0 = none charged). */
  extraEmployeePrice: number;
}

export const CUSTOM_PLAN_ID = 'custom';

/** How an organization's subscription is named on screen, from its saved plan id. Any other id is from before module-based pricing. Pure. */
export function subscriptionLabel(planId: string | null | undefined): string {
  if (!planId) return 'No subscription';
  return planId === CUSTOM_PLAN_ID ? 'Module-based' : 'Earlier subscription';
}

/** "Earlier subscription → Module-based", or just the one it is now. Pure. */
export function subscriptionChange(from: string | null | undefined, to: string | null | undefined): string {
  const [a, b] = [subscriptionLabel(from), subscriptionLabel(to)];
  return from && a !== b ? `${a} → ${b}` : b;
}

export interface BillPlan {
  /** When given, a price lock is used only if it is for this plan. */
  id?: string;
  price_monthly: number | null;
  included_users: number | null;
  extra_user_price: number | null;
  modules: ModuleKey[];
}

export interface OrgBill {
  /** Plan (or custom plan) price. null = quoted, not priced. */
  planPrice: number | null;
  includedEmployees: number | null;
  extraEmployees: number;
  extraEmployeePrice: number;
  extraEmployeesTotal: number;
  addOns: BilledAddOn[];
  /** Add-ons after the employee multiplier. */
  addOnsTotal: number;
  /** The employee multiplier applied to tiered add-ons (1 when none apply). */
  multiplier: number;
  /** Plan + extra employees + add-ons, before the discount. */
  gross: number;
  /** Negotiated discount for the month, ₹. */
  discount: number;
  /** gross − discount (before GST); 0 when the plan is quoted. */
  total: number;
  quoted: boolean;
  /** Features the organization has: its plan's (or custom plan's) plus add-ons. */
  modules: ModuleKey[];
  /** The plan prices are the organization's locked prices, not today's list prices. */
  locked: boolean;
}

/**
 * What an organization pays per month: plan + employees above the plan +
 * add-ons − its discount, worked out by the one subscription calculator
 * (lib/platform/subscriptionPricing.ts). A price lock for the same plan
 * replaces the plan's list prices, so a later list-price change never
 * reprices the organization. Pure.
 */
export function orgMonthlyBill(input: {
  plan: BillPlan | null;
  custom?: OrgCustomPlan | null;
  addOns?: OrgAddOn[] | null;
  employees: number;
  /** The organization's agreed plan prices (profile.priceLock). Used only when it is for this plan. */
  lock?: PriceLock | null;
  /** Negotiated monthly discount (profile.billingDiscount). */
  discount?: PriceDiscount | null;
  /** Employee tiers for tiered add-ons; the lock's when there is one. */
  tiers?: MultiplierTier[];
}): OrgBill {
  const custom = input.custom ?? null;
  const plan = input.plan;
  const lock = !custom && plan && input.lock && (!plan.id || plan.id === input.lock.planId) ? input.lock : null;
  const planPrice = custom ? custom.priceMonthly : lock ? lock.priceMonthly : plan ? plan.price_monthly : 0;
  const included = custom ? custom.employees : lock ? lock.includedEmployees : plan ? plan.included_users : null;
  const extraPrice = (custom ? custom.extraEmployeePrice : lock ? lock.extraEmployeePrice : plan?.extra_user_price) ?? 0;
  const baseModules = custom ? custom.modules : plan?.modules ?? [];
  const tiers = lock?.tiers ?? input.tiers ?? DEFAULT_PRICING_RULES.tiers;
  const addOns = (input.addOns ?? []).filter((a) => isAddOnKey(a.key));
  const price = calculateSubscription({
    plan: { id: 'plan', name: 'Plan', priceMonthly: planPrice, includedEmployees: included, extraEmployeePrice: extraPrice, modules: baseModules },
    employees: input.employees,
    addOns: addOns.map((a) => ({ key: a.key, name: a.key, basePrice: Number(a.priceMonthly) || 0, scaling: a.scaling ?? 'flat', moduleKey: addOnModuleKey(a.key) })),
    discount: input.discount ?? null,
    cycle: 'monthly',
    rules: { tiers, annualDiscountPct: 0 },
    gstRate: 0
  });
  const lineOf = new Map(price.lines.filter((l) => l.kind === 'addon').map((l) => [l.key, l]));
  const billed: BilledAddOn[] = addOns
    .filter((a) => lineOf.has(a.key))
    .map((a) => {
      const l = lineOf.get(a.key)!;
      return { ...a, amount: fromPaise(l.amountPaise), multiplier: l.multiplier ?? 1 };
    });
  const quoted = planPrice === null;
  const multiplier = tierMultiplier(tiers, input.employees).multiplier ?? 1;
  return {
    planPrice,
    includedEmployees: included,
    extraEmployees: price.extraEmployees,
    extraEmployeePrice: extraPrice,
    extraEmployeesTotal: fromPaise(price.overagePaise),
    addOns: billed,
    addOnsTotal: fromPaise(price.addOnsPaise),
    multiplier,
    gross: quoted ? 0 : fromPaise(price.monthlyGrossPaise),
    discount: quoted ? 0 : fromPaise(price.monthlyDiscountPaise),
    total: quoted ? 0 : fromPaise(price.monthlySubtotalPaise),
    quoted,
    modules: [...new Set([...baseModules, ...billed.map((a) => a.key).filter((k): k is ModuleKey => MODULE_KEYS.has(k))])],
    locked: !!lock
  };
}

export const ADDON_SCALINGS: readonly AddOnScaling[] = ['tiered', 'flat', 'perEmployee'];

/** What an organization's profile says about its billing. */
export interface OrgBillingProfile {
  custom: OrgCustomPlan | null;
  addOns: OrgAddOn[];
  /** Agreed plan prices (profile.priceLock); null = billed at the plan's list prices. */
  lock: PriceLock | null;
  /** profile.billingCycle; monthly when not set. */
  cycle: BillingCycle;
  /** profile.billingDiscount: negotiated monthly discount. */
  discount: PriceDiscount | null;
}

/** Reads profile.custom / addOns / priceLock / billingCycle / billingDiscount safely (jsonb). Pure. */
export function readOrgBilling(profile: unknown): OrgBillingProfile {
  const p = (profile && typeof profile === 'object' ? profile : {}) as Record<string, unknown>;
  const c = p.custom as Partial<OrgCustomPlan> | undefined;
  const custom =
    p.plan === CUSTOM_PLAN_ID && c && typeof c === 'object'
      ? {
          employees: Math.max(0, Math.floor(Number(c.employees) || 0)),
          modules: (Array.isArray(c.modules) ? c.modules : []).filter((k): k is ModuleKey => MODULE_KEYS.has(String(k))),
          priceMonthly: Math.max(0, Number(c.priceMonthly) || 0),
          extraEmployeePrice: Math.max(0, Number(c.extraEmployeePrice) || 0)
        }
      : null;
  const addOns = (Array.isArray(p.addOns) ? p.addOns : [])
    .filter((a): a is OrgAddOn => !!a && typeof a === 'object' && isAddOnKey(String((a as OrgAddOn).key)))
    .map((a) => {
      const scaling = ADDON_SCALINGS.includes(a.scaling as AddOnScaling) && a.scaling !== 'flat' ? a.scaling : undefined;
      return { key: String(a.key), priceMonthly: Math.max(0, Number(a.priceMonthly) || 0), ...(scaling ? { scaling } : {}) };
    });
  const lock = readPriceLock(p.priceLock);
  let discount: PriceDiscount | null = null;
  try {
    discount = parseDiscount(p.billingDiscount);
  } catch {
    discount = null;
  }
  return {
    custom,
    addOns,
    lock: lock && lock.planId === p.plan ? lock : null,
    cycle: p.billingCycle === 'yearly' ? 'yearly' : 'monthly',
    discount
  };
}

/**
 * Validates an organization's billing from the plan control: a custom plan
 * (when the plan is 'custom') and add-on features (any not already in the
 * plan). Throws a message for the first problem. Pure.
 */
export function parseOrgBillingInput(
  raw: { custom?: unknown; addOns?: unknown },
  isCustom: boolean,
  planModules: readonly ModuleKey[],
  /** Add-ons that can be sold (the active catalog); others are refused. */
  addOnNames: ReadonlyMap<string, string> = new Map(ALL_MODULES.map((m) => [m.key, m.name])),
  options: {
    /** How each catalog add-on scales (a NEW add-on gets this). Missing = flat. */
    scaling?: ReadonlyMap<string, AddOnScaling>;
    /** The organization's add-ons today: one it keeps keeps the scaling it was sold with. */
    held?: readonly OrgAddOn[];
  } = {}
): { custom: OrgCustomPlan | null; addOns: OrgAddOn[] } {
  const money = (v: unknown, label: string) => {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    if (!Number.isFinite(n) || n < 0 || n > MAX) throw new Error(`${label}: enter an amount of 0 or more.`);
    return Math.round(n * 100) / 100;
  };
  let custom: OrgCustomPlan | null = null;
  if (isCustom) {
    const c = (raw.custom && typeof raw.custom === 'object' ? raw.custom : {}) as Record<string, unknown>;
    const employees = Number(c.employees);
    if (!Number.isInteger(employees) || employees < 1 || employees > 1_000_000) throw new Error('Subscription: users must be a whole number, 1 or more.');
    const modules = [...new Set((Array.isArray(c.modules) ? c.modules : []).map(String))].filter((k): k is ModuleKey => MODULE_KEYS.has(k));
    if (!modules.length) throw new Error('Subscription: pick at least one module.');
    custom = {
      employees,
      modules,
      priceMonthly: money(c.priceMonthly, 'Subscription price'),
      extraEmployeePrice: c.extraEmployeePrice === '' || c.extraEmployeePrice == null ? 0 : money(c.extraEmployeePrice, 'Price per extra employee')
    };
  }
  const base = new Set<string>(custom ? custom.modules : planModules);
  const seen = new Set<string>();
  const addOns: OrgAddOn[] = [];
  for (const a of Array.isArray(raw.addOns) ? raw.addOns : []) {
    const key = String((a as OrgAddOn)?.key ?? '');
    if (!addOnNames.has(key) || base.has(addOnModuleKey(key) ?? key) || seen.has(key)) continue;
    seen.add(key);
    const held = options.held?.find((h) => h.key === key);
    const scaling = held ? held.scaling : options.scaling?.get(key);
    addOns.push({ key, priceMonthly: money((a as OrgAddOn).priceMonthly, `${addOnNames.get(key)} add-on`), ...(scaling && scaling !== 'flat' ? { scaling } : {}) });
  }
  return { custom, addOns };
}

/* --------------------------------- add-on catalog --------------------------------- */

export const CUSTOM_ADDON_PREFIX = 'custom:';
/** A Module Master module sold as an add-on (docs/enterprise-saas-audit.md §21). */
export const MODULE_ADDON_PREFIX = 'module:';
const MODULE_ADDON_RE = /^module:([a-z][a-zA-Z0-9-]{1,59})$/;

/**
 * A feature key, 'custom:<id>', or 'module:<key>' for a Module Master module
 * that isn't a built-in feature (built-in features are sold by their own key).
 */
export function isAddOnKey(key: string): boolean {
  if (MODULE_KEYS.has(key) || /^custom:[a-z0-9-]{1,40}$/.test(key)) return true;
  const m = MODULE_ADDON_RE.exec(key);
  return !!m && !MODULE_KEYS.has(m[1]);
}

/** The module an add-on unlocks: the feature's key, the Module Master key, or null for a non-module add-on. Pure. */
export function addOnModuleKey(key: string): string | null {
  if (MODULE_KEYS.has(key)) return key;
  const m = MODULE_ADDON_RE.exec(key);
  return m && !MODULE_KEYS.has(m[1]) ? m[1] : null;
}

/** The fields of a Module Master module that decide whether, and at what price, it is sold as an add-on. */
export interface SellableModule {
  key: string;
  name: string;
  description: string;
  status: 'draft' | 'active' | 'deprecated' | 'archived';
  availability: 'platform' | 'shared' | 'org_specific';
  priceMonthly: number | null;
}

/**
 * Module Master modules sold as add-ons, at their list price per month (flat).
 * Only modules that aren't built-in features (those sell from the feature
 * catalog), have a list price (null = not sold separately), aren't built for
 * one organization (billed through its customization), and are live. A
 * deprecated module is no longer offered, but an organization that has it
 * keeps it. Pure.
 */
export function moduleAddOnItems(modules: readonly SellableModule[]): AddOnItem[] {
  return modules
    .filter((m) => !MODULE_KEYS.has(m.key) && m.priceMonthly !== null && m.priceMonthly >= 0 && m.availability !== 'org_specific')
    .filter((m) => m.status === 'active' || m.status === 'deprecated')
    .map((m) => ({
      key: `${MODULE_ADDON_PREFIX}${m.key}`,
      name: m.name,
      description: m.description,
      kind: 'module' as const,
      group: 'Module Master',
      charge: 'flat' as const,
      unitCost: 0,
      unitPrice: m.priceMonthly as number,
      autoPrice: false,
      active: m.status === 'active'
    }));
}

/** An add-on made in the Platform (not a feature): e.g. extra storage, priority support, onboarding. */
export interface CustomAddOn {
  id: string;
  name: string;
  description: string;
  /**
   * flat: one amount per month; tiered: a base price per month × the employee
   * multiplier (Billing rules); perEmployee: per employee per month.
   */
  charge: AddOnCharge;
  /** Max cost to us, ₹ (per employee, or per month when flat / tiered). */
  costInr: number;
  /** Price, ₹ (same unit as the cost). null = cost + margin. */
  priceInr: number | null;
  active: boolean;
}

export type AddOnCharge = 'perEmployee' | 'flat' | 'tiered';
export const ADDON_CHARGE_LABEL: Record<AddOnCharge, string> = {
  tiered: 'Base price × employee multiplier',
  flat: 'Flat per month',
  perEmployee: 'Per employee'
};

/** Edits to a feature sold as an add-on (its cost lives in the pricing model's featureCosts). */
export interface FeatureAddOnSettings {
  /**
   * Base price per month, ₹, before the employee multiplier. null / missing =
   * the list price in DEFAULT_FEATURE_PRICES (lib/platform/subscriptionPricing.ts).
   */
  priceMonthly?: number | null;
  /** false = not offered as an add-on. */
  active?: boolean;
}

export interface AddOnCatalog {
  features: Partial<Record<ModuleKey, FeatureAddOnSettings>>;
  custom: CustomAddOn[];
}

export const EMPTY_ADDON_CATALOG: AddOnCatalog = { features: {}, custom: [] };

/** One add-on as sold: what it costs us, what we charge, per what. */
export interface AddOnItem {
  key: string;
  name: string;
  description: string;
  /** feature: a built-in feature; custom: made in Add-ons; module: a Module Master module at its list price. */
  kind: 'feature' | 'custom' | 'module';
  group: string;
  charge: AddOnCharge;
  /** Max cost per unit (per employee for per-employee custom add-ons, else per month), ₹. */
  unitCost: number;
  /** Price per unit, ₹: per month before the multiplier when tiered. */
  unitPrice: number;
  /** true when the price is the default (list price, or cost + margin), not typed in. */
  autoPrice: boolean;
  /** The price is a starting price ("₹1,499 onwards"). */
  priceFrom?: boolean;
  /** false = a feature with no price: in every plan, not sold on its own. */
  priced?: boolean;
  active: boolean;
}

const GROUP_OF = new Map(MODULE_GROUPS.flatMap((g) => g.modules.map((m) => [m.key, g.title] as const)));

/** Every add-on — one per feature, then the custom ones — with its cost and price. Pure. */
export function listAddOns(model: PricingModel, catalog: AddOnCatalog): AddOnItem[] {
  const m = multiplier(model);
  const features: AddOnItem[] = ALL_MODULES.map((mod) => {
    const set = catalog.features[mod.key] ?? {};
    const unitCost = featureCost(model, mod.key);
    const typed = typeof set.priceMonthly === 'number' && Number.isFinite(set.priceMonthly) ? set.priceMonthly : null;
    const listPrice = DEFAULT_FEATURE_PRICES[mod.key] ?? null;
    const price = typed ?? listPrice;
    return {
      key: mod.key,
      name: mod.name,
      description: mod.summary,
      kind: 'feature',
      group: GROUP_OF.get(mod.key) || 'Features',
      charge: 'tiered',
      unitCost,
      unitPrice: price ?? 0,
      autoPrice: typed === null,
      priceFrom: PRICE_FROM_FEATURES.includes(mod.key),
      priced: price !== null,
      active: set.active !== false && price !== null
    };
  });
  const custom: AddOnItem[] = catalog.custom.map((c) => ({
    key: `${CUSTOM_ADDON_PREFIX}${c.id}`,
    name: c.name,
    description: c.description,
    kind: 'custom',
    group: 'Other add-ons',
    charge: c.charge,
    unitCost: c.costInr,
    unitPrice: c.priceInr ?? roundUp(c.costInr * m, model.roundTo),
    autoPrice: c.priceInr === null,
    active: c.active
  }));
  return [...features, ...custom];
}

/**
 * An add-on's monthly cost and price for `employees` people. Flat add-ons
 * ignore the count; tiered ones are the base price × the employee multiplier
 * (1 when above the last tier — that size is quoted); a feature's cost is per
 * month whatever the size. Pure.
 */
export function addOnMonthly(
  item: Pick<AddOnItem, 'charge' | 'unitCost' | 'unitPrice'> & { kind?: AddOnItem['kind'] },
  employees: number,
  roundTo = 1,
  tiers: readonly MultiplierTier[] = DEFAULT_PRICING_RULES.tiers
): { maxCost: number; price: number; multiplier: number } {
  const n = Math.max(0, Math.floor(employees));
  const costUnits = item.kind !== 'feature' && item.charge === 'perEmployee' ? n : 1;
  if (item.charge === 'tiered') {
    const multiplier = tierMultiplier(tiers, n).multiplier ?? 1;
    return { maxCost: item.unitCost * costUnits, price: Math.round(item.unitPrice * multiplier * 100) / 100, multiplier };
  }
  const units = item.charge === 'flat' ? 1 : n;
  return { maxCost: item.unitCost * costUnits, price: roundUp(item.unitPrice * units, roundTo), multiplier: 1 };
}

/** How an organization's add-on bought from this catalog item scales. Pure. */
export function addOnScaling(item: Pick<AddOnItem, 'charge'>): AddOnScaling {
  return item.charge;
}

/** Shapes an add-on for the subscription calculator. Pure. */
export function addOnForPricing(item: Pick<AddOnItem, 'key' | 'name' | 'charge' | 'unitPrice' | 'priceFrom'>) {
  return { key: item.key, name: item.name, basePrice: item.unitPrice, scaling: addOnScaling(item), moduleKey: addOnModuleKey(item.key), priceFrom: item.priceFrom };
}

const ADDON_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** Validates the add-on catalog from the Add-ons page. Pure. */
export function validateAddOnCatalog(input: unknown): { ok: true; catalog: AddOnCatalog } | { ok: false; error: string } {
  const src = input && typeof input === 'object' ? (input as Record<string, unknown>) : null;
  if (!src) return { ok: false, error: 'Send the add-ons as an object.' };
  const catalog: AddOnCatalog = { features: {}, custom: [] };
  const amount = (v: unknown): number | null | 'bad' => {
    if (v === '' || v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 && n <= MAX ? Math.round(n * 100) / 100 : 'bad';
  };
  const features = src.features && typeof src.features === 'object' ? (src.features as Record<string, FeatureAddOnSettings>) : {};
  for (const [key, set] of Object.entries(features)) {
    if (!MODULE_KEYS.has(key) || !set || typeof set !== 'object') continue;
    // pricePerEmployee (before tiered pricing) is no longer read: a feature falls back to its list price.
    const price = amount(set.priceMonthly);
    if (price === 'bad') return { ok: false, error: `${NAMES.get(key as ModuleKey)}: enter a price of 0 or more, or leave it empty.` };
    catalog.features[key as ModuleKey] = { priceMonthly: price, active: set.active !== false };
  }
  const seen = new Set<string>();
  for (const raw of Array.isArray(src.custom) ? src.custom : []) {
    const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const name = typeof c.name === 'string' ? c.name.trim().slice(0, 80) : '';
    if (!name) return { ok: false, error: 'Every add-on needs a name.' };
    const id = typeof c.id === 'string' && c.id ? c.id : name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    if (!ADDON_ID.test(id)) return { ok: false, error: `${name}: use letters or digits in the name.` };
    if (seen.has(id)) return { ok: false, error: `Two add-ons are called “${name}”.` };
    seen.add(id);
    const cost = amount(c.costInr);
    const price = amount(c.priceInr);
    if (cost === 'bad' || cost === null) return { ok: false, error: `${name}: enter its cost (0 or more).` };
    if (price === 'bad') return { ok: false, error: `${name}: enter a price of 0 or more, or leave it empty.` };
    catalog.custom.push({
      id,
      name,
      description: typeof c.description === 'string' ? c.description.trim().slice(0, 300) : '',
      charge: c.charge === 'flat' || c.charge === 'tiered' ? c.charge : 'perEmployee',
      costInr: cost,
      priceInr: price,
      active: c.active !== false
    });
  }
  return { ok: true, catalog };
}

/** Stored value, or an empty catalog if it can't be read. Pure. */
export function mergeAddOnCatalog(stored: unknown): AddOnCatalog {
  const r = validateAddOnCatalog(stored);
  return r.ok ? r.catalog : { features: {}, custom: [] };
}
