import { ALL_MODULES, MODULE_GROUPS, type ModuleKey } from '../plans';

// Cost-based pricing — pure, safe in client and server code.
//
// A price is built from what we expect it to COST us at the MAX rates, then
// the margin is added on top (100% margin = double the max cost):
//
//   max cost = fixed cost per organization
//            + employees × cost per employee
//            + employees × Σ cost of each feature (per employee)
//   price    = max cost × (1 + margin%)  — rounded up
//
// Employees and the number of features drive the price, because they drive
// the cost: more people → more records, files, emails and logins; every
// extra feature → more of each per person.
//
// The model is edited in Platform → Plans → Pricing model; the numbers are
// stored in platform_settings ('pricing_model', lib/platform/pricing.ts).

/** One line of the cost sheet: a monthly cost, ₹. */
export interface CostLine {
  name: string;
  monthlyInr: number;
}

export interface PricingModel {
  /** Margin added on top of the max cost, %. 100 = double the cost. */
  marginPct: number;
  /**
   * Platform-wide monthly bills (server, backups, domain, development…),
   * shared equally by `expectedOrganizations`.
   */
  platformCosts: CostLine[];
  /** How many paying organizations share the platform costs. */
  expectedOrganizations: number;
  /** Monthly costs of each organization on its own (support, onboarding…). */
  orgCosts: CostLine[];
  /**
   * Fixed cost of serving one organization, ₹ per month — WORKED OUT, not typed:
   * Σ platform costs ÷ expected organizations + Σ per-organization costs.
   */
  orgBaseInr: number;
  /** Max core cost of one employee, ₹ per month (sign-ins, records, files, emails). */
  perEmployeeInr: number;
  /** Max cost of one feature for one employee, ₹ per month — used for every feature without its own figure. */
  featurePerEmployeeInr: number;
  /** A feature's own cost per employee per month, ₹ (heavier features cost more). */
  featureCosts: Partial<Record<ModuleKey, number>>;
  /** A yearly price is the monthly price × this many months (10 = two months free). */
  yearlyMonths: number;
  /** Prices are rounded UP to a multiple of this, ₹ (0 = to the paisa). */
  roundTo: number;
}

/** Σ platform costs ÷ expected organizations + Σ per-organization costs. Pure. */
export function orgBaseFromSheet(m: Pick<PricingModel, 'platformCosts' | 'expectedOrganizations' | 'orgCosts'>): number {
  const sum = (lines: CostLine[]) => lines.reduce((n, l) => n + (Number(l.monthlyInr) || 0), 0);
  const shared = m.expectedOrganizations > 0 ? sum(m.platformCosts) / m.expectedOrganizations : 0;
  return Math.round((shared + sum(m.orgCosts)) * 100) / 100;
}

// Everything counted (December 2026). Measured in our database: 45 employees,
// 55 MB of data after ~4 months (~0.3 MB per employee a month), ~0.3 MB of files
// per employee a month, ~7 emails per employee a month, no AI calls yet — under
// ₹1 per employee a month at the max rates. Almost all the cost is FIXED.
// Bills not visible in the app are estimates: replace them with the real ones.
const DEFAULT_PLATFORM_COSTS: CostLine[] = [
  { name: 'Server (app + database)', monthlyInr: 1500 },
  { name: 'Backups (off-server copies)', monthlyInr: 300 },
  { name: 'Domain, email & tools', monthlyInr: 100 },
  { name: 'Development & maintenance', monthlyInr: 20000 }
];
const DEFAULT_ORG_COSTS: CostLine[] = [{ name: 'Support & onboarding (2 h × ₹400)', monthlyInr: 800 }];

export const DEFAULT_PRICING_MODEL: PricingModel = {
  marginPct: 100,
  platformCosts: DEFAULT_PLATFORM_COSTS,
  expectedOrganizations: 10,
  orgCosts: DEFAULT_ORG_COSTS,
  orgBaseInr: orgBaseFromSheet({ platformCosts: DEFAULT_PLATFORM_COSTS, expectedOrganizations: 10, orgCosts: DEFAULT_ORG_COSTS }),
  // Measured ≈ ₹0.2 (data + files + email); ₹1 for growth + ₹2 kept for AI use.
  perEmployeeInr: 3,
  // Per feature per employee: headroom — usage is not split by feature yet.
  featurePerEmployeeInr: 0.5,
  featureCosts: {},
  yearlyMonths: 10,
  // Whole rupees only, so the price stays at the margin (100% = exactly double).
  roundTo: 1
};

const MODULE_KEYS = new Set<string>(ALL_MODULES.map((m) => m.key));
const MAX = 10_000_000;

export const roundUp = (n: number, step: number) => {
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (step > 0) return Math.ceil(n / step - 1e-9) * step;
  return Math.ceil(n * 100 - 1e-9) / 100;
};

const multiplier = (m: PricingModel) => 1 + m.marginPct / 100;

/** One feature's max cost per employee per month, ₹. */
export function featureCost(model: PricingModel, key: ModuleKey): number {
  const own = model.featureCosts[key];
  return typeof own === 'number' && Number.isFinite(own) && own >= 0 ? own : model.featurePerEmployeeInr;
}

export interface PriceQuote {
  employees: number;
  features: number;
  baseCost: number;
  employeeCost: number;
  featureCost: number;
  /** Max cost to serve, ₹ per month. */
  maxCost: number;
  /** maxCost × (1 + margin), rounded up. */
  priceMonthly: number;
  priceYearly: number;
  /** Price of one more employee per month (their core cost + every included feature, with margin), to the rupee. */
  extraEmployeePrice: number;
  /** Each feature: its max cost for these employees and its share of the price. */
  lines: { key: ModuleKey; name: string; perEmployee: number; cost: number }[];
}

const NAMES = new Map(ALL_MODULES.map((m) => [m.key, m.name]));

/** Cost-based price for `employees` people using `modules`. Pure. */
export function quotePrice(model: PricingModel, input: { employees: number; modules: readonly ModuleKey[] }): PriceQuote {
  const employees = Math.max(0, Math.floor(Number(input.employees) || 0));
  const modules = [...new Set(input.modules)].filter((k) => MODULE_KEYS.has(k));
  const lines = modules.map((key) => {
    const perEmployee = featureCost(model, key);
    return { key, name: NAMES.get(key) || key, perEmployee, cost: perEmployee * employees };
  });
  const baseCost = model.orgBaseInr;
  const employeeCost = employees * model.perEmployeeInr;
  const featureTotal = lines.reduce((n, l) => n + l.cost, 0);
  const maxCost = baseCost + employeeCost + featureTotal;
  const priceMonthly = roundUp(maxCost * multiplier(model), model.roundTo);
  const perHead = model.perEmployeeInr + lines.reduce((n, l) => n + l.perEmployee, 0);
  return {
    employees,
    features: modules.length,
    baseCost,
    employeeCost,
    featureCost: featureTotal,
    maxCost,
    priceMonthly,
    priceYearly: roundUp(priceMonthly * model.yearlyMonths, model.roundTo),
    extraEmployeePrice: roundUp(perHead * multiplier(model), 1),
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
  const num = (key: keyof PricingModel, label: string, min: number, max: number): number => {
    const raw = src[key];
    const v = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
    if (!Number.isFinite(v)) errors[key] = `${label} must be a number.`;
    else if (v < min || v > max) errors[key] = `${label} must be between ${min} and ${max.toLocaleString('en-IN')}.`;
    return Number.isFinite(v) ? v : (DEFAULT_PRICING_MODEL[key] as number);
  };
  const lines = (key: 'platformCosts' | 'orgCosts', label: string): CostLine[] => {
    const raw = src[key];
    if (!Array.isArray(raw)) return DEFAULT_PRICING_MODEL[key].map((l) => ({ ...l }));
    const out: CostLine[] = [];
    raw.forEach((l, i) => {
      const row = (l && typeof l === 'object' ? l : {}) as Record<string, unknown>;
      const name = typeof row.name === 'string' ? row.name.trim().slice(0, 80) : '';
      const amount = row.monthlyInr === '' || row.monthlyInr == null ? 0 : Number(row.monthlyInr);
      if (!name && !amount) return; // an empty row is dropped
      if (!name) errors[`${key}.${i}`] = `${label}: every cost needs a name.`;
      else if (!Number.isFinite(amount) || amount < 0 || amount > MAX) errors[`${key}.${i}`] = `${label} — ${name}: enter an amount of 0 or more.`;
      else out.push({ name, monthlyInr: amount });
    });
    return out;
  };
  const platformCosts = lines('platformCosts', 'Platform costs');
  const orgCosts = lines('orgCosts', 'Per-organization costs');
  const expectedOrganizations = num('expectedOrganizations', 'Paying organizations', 1, 100_000);
  const model: PricingModel = {
    marginPct: num('marginPct', 'Margin', 0, 1000),
    platformCosts,
    expectedOrganizations,
    orgCosts,
    orgBaseInr: orgBaseFromSheet({ platformCosts, expectedOrganizations, orgCosts }),
    perEmployeeInr: num('perEmployeeInr', 'Cost per employee', 0, MAX),
    featurePerEmployeeInr: num('featurePerEmployeeInr', 'Cost per feature', 0, MAX),
    featureCosts: {},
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

/** Stored value over the defaults; anything invalid keeps its default. Pure. */
export function mergePricingModel(stored: unknown): PricingModel {
  const fresh = (): PricingModel => ({
    ...DEFAULT_PRICING_MODEL,
    platformCosts: DEFAULT_PRICING_MODEL.platformCosts.map((l) => ({ ...l })),
    orgCosts: DEFAULT_PRICING_MODEL.orgCosts.map((l) => ({ ...l })),
    featureCosts: {}
  });
  if (!stored || typeof stored !== 'object') return fresh();
  const merged = { ...fresh(), ...(stored as Record<string, unknown>) };
  const r = validatePricingModel(merged);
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
  priceMonthly: number;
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

export interface BillPlan {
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
  addOns: OrgAddOn[];
  addOnsTotal: number;
  /** Everything above; 0 when the plan is quoted. */
  total: number;
  quoted: boolean;
  /** Features the organization has: its plan's (or custom plan's) plus add-ons. */
  modules: ModuleKey[];
}

/** What an organization pays per month: plan + employees above the plan + add-ons. Pure. */
export function orgMonthlyBill(input: {
  plan: BillPlan | null;
  custom?: OrgCustomPlan | null;
  addOns?: OrgAddOn[] | null;
  employees: number;
}): OrgBill {
  const custom = input.custom ?? null;
  const plan = input.plan;
  const planPrice = custom ? custom.priceMonthly : plan ? plan.price_monthly : 0;
  const included = custom ? custom.employees : plan ? plan.included_users : null;
  const extraPrice = (custom ? custom.extraEmployeePrice : plan?.extra_user_price) ?? 0;
  const baseModules = custom ? custom.modules : plan?.modules ?? [];
  const addOns = (input.addOns ?? []).filter((a) => isAddOnKey(a.key) && !(baseModules as string[]).includes(addOnModuleKey(a.key) ?? a.key));
  const extraEmployees = included === null ? 0 : Math.max(0, Math.floor(input.employees) - included);
  const extraEmployeesTotal = extraEmployees * extraPrice;
  const addOnsTotal = addOns.reduce((n, a) => n + (Number(a.priceMonthly) || 0), 0);
  const quoted = planPrice === null;
  return {
    planPrice,
    includedEmployees: included,
    extraEmployees,
    extraEmployeePrice: extraPrice,
    extraEmployeesTotal,
    addOns,
    addOnsTotal,
    total: quoted ? 0 : (planPrice ?? 0) + extraEmployeesTotal + addOnsTotal,
    quoted,
    modules: [...new Set([...baseModules, ...addOns.map((a) => a.key).filter((k): k is ModuleKey => MODULE_KEYS.has(k))])]
  };
}

/** Reads profile.custom / profile.addOns safely (they are jsonb). Pure. */
export function readOrgBilling(profile: unknown): { custom: OrgCustomPlan | null; addOns: OrgAddOn[] } {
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
    .map((a) => ({ key: String(a.key), priceMonthly: Math.max(0, Number(a.priceMonthly) || 0) }));
  return { custom, addOns };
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
  addOnNames: ReadonlyMap<string, string> = new Map(ALL_MODULES.map((m) => [m.key, m.name]))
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
    if (!Number.isInteger(employees) || employees < 1 || employees > 1_000_000) throw new Error('Custom plan: employees must be a whole number, 1 or more.');
    const modules = [...new Set((Array.isArray(c.modules) ? c.modules : []).map(String))].filter((k): k is ModuleKey => MODULE_KEYS.has(k));
    if (!modules.length) throw new Error('Custom plan: pick at least one feature.');
    custom = {
      employees,
      modules,
      priceMonthly: money(c.priceMonthly, 'Custom plan price'),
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
    addOns.push({ key, priceMonthly: money((a as OrgAddOn).priceMonthly, `${addOnNames.get(key)} add-on`) });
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
  /** Charged per employee per month, or one flat amount per month. */
  charge: 'perEmployee' | 'flat';
  /** Max cost to us, ₹ (per employee, or per month when flat). */
  costInr: number;
  /** Price, ₹ (same unit as the cost). null = cost + margin. */
  priceInr: number | null;
  active: boolean;
}

/** Edits to a feature sold as an add-on (its cost lives in the pricing model's featureCosts). */
export interface FeatureAddOnSettings {
  /** Price per employee per month, ₹. null / missing = cost + margin. */
  pricePerEmployee?: number | null;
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
  charge: 'perEmployee' | 'flat';
  /** Max cost per unit (per employee, or per month when flat), ₹. */
  unitCost: number;
  /** Price per unit, ₹. */
  unitPrice: number;
  /** true when the price is cost + margin (not typed in). */
  autoPrice: boolean;
  active: boolean;
}

const GROUP_OF = new Map(MODULE_GROUPS.flatMap((g) => g.modules.map((m) => [m.key, g.title] as const)));

/** Every add-on — one per feature, then the custom ones — with its cost and price. Pure. */
export function listAddOns(model: PricingModel, catalog: AddOnCatalog): AddOnItem[] {
  const m = multiplier(model);
  const features: AddOnItem[] = ALL_MODULES.map((mod) => {
    const set = catalog.features[mod.key] ?? {};
    const unitCost = featureCost(model, mod.key);
    const typed = typeof set.pricePerEmployee === 'number' && Number.isFinite(set.pricePerEmployee) ? set.pricePerEmployee : null;
    return {
      key: mod.key,
      name: mod.name,
      description: mod.summary,
      kind: 'feature',
      group: GROUP_OF.get(mod.key) || 'Features',
      charge: 'perEmployee',
      unitCost,
      unitPrice: typed ?? roundUp(unitCost * m, 0),
      autoPrice: typed === null,
      active: set.active !== false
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

/** An add-on's monthly cost and price for `employees` people (flat add-ons ignore the count). Pure. */
export function addOnMonthly(item: Pick<AddOnItem, 'charge' | 'unitCost' | 'unitPrice'>, employees: number, roundTo = 1): { maxCost: number; price: number } {
  const n = item.charge === 'flat' ? 1 : Math.max(0, Math.floor(employees));
  return { maxCost: item.unitCost * n, price: roundUp(item.unitPrice * n, roundTo) };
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
    const price = amount(set.pricePerEmployee);
    if (price === 'bad') return { ok: false, error: `${NAMES.get(key as ModuleKey)}: enter a price of 0 or more, or leave it empty.` };
    catalog.features[key as ModuleKey] = { pricePerEmployee: price, active: set.active !== false };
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
      charge: c.charge === 'flat' ? 'flat' : 'perEmployee',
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
