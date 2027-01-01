import { withRequired, type ScreenSection } from './screenPlan';
import { cycleCharges, discountPaise, formatRupees, fromPaise, gstPaise, roundRupees, toPaise, type BillingCycle, type PriceDiscount } from './subscriptionPricing';

// THE price calculator for module-based subscriptions — pure, safe in client
// and server code. The pricing page, an organization's own subscription page
// and the Platform all show what priceModules() returns, and the server runs
// it again on everything that is submitted: a browser only ever sends what was
// picked, never an amount.
//
//   modules    = Σ price of each picked module
//   users      = users × rate
//   storage    = GB above the included storage × rate
//   admin fee  = ₹0 once modules + users + storage reach the threshold,
//                otherwise one flat fee (only when an Administration module is
//                picked). With the rule off, each has its own price.
//   monthly    = modules + users + storage + admin fee
//   yearly     = monthly × 12 − yearly discount
//   payable    = (monthly or yearly) + GST
//
// A module is a sidebar module as Platform → Organization → Modules lists it
// (lib/platform/screenPlan.ts). Its name and department come from there; only
// its price and on/off state are stored for pricing. Money is worked in paise.

/** The menu department whose modules follow the Administration rule. */
export const ADMIN_DEPARTMENT = 'Administration';
export const MAX_USERS = 100_000;
export const MAX_STORAGE_GB = 100_000;
const MAX_MONEY = 1_000_000;

/* ----------------------------------- settings ----------------------------------- */

export interface ModulePricingSettings {
  userPricingEnabled: boolean;
  /** ₹ per user per month. */
  userPrice: number;
  minUsers: number;
  storageEnabled: boolean;
  /** ₹ per GB per month. */
  storagePrice: number;
  /** GB every subscription has at no charge. */
  includedStorageGb: number;
  adminRuleEnabled: boolean;
  /** Administration is free from this monthly amount (before GST and the yearly discount). */
  adminThreshold: number;
  /** ₹ per month for Administration below the threshold. */
  adminFee: number;
}

export const MODULE_PRICING_KEY = 'module_pricing';

/** Used until the Platform saves its own. */
export const DEFAULT_MODULE_PRICING: ModulePricingSettings = {
  userPricingEnabled: true,
  userPrice: 100,
  minUsers: 1,
  storageEnabled: true,
  storagePrice: 10,
  includedStorageGb: 0,
  adminRuleEnabled: true,
  adminThreshold: 7000,
  adminFee: 1000
};

export class ModulePricingError extends Error {}

const blank = (v: unknown) => v === '' || v === null || v === undefined;

export function parsePrice(v: unknown, label: string): number {
  const n = blank(v) ? NaN : Number(v);
  if (!Number.isFinite(n) || n < 0 || n > MAX_MONEY) throw new ModulePricingError(`${label}: enter an amount of ₹0 or more.`);
  return roundRupees(n);
}

function whole(v: unknown, label: string, min: number, max: number): number {
  const n = blank(v) ? NaN : Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new ModulePricingError(`${label}: enter a whole number from ${min.toLocaleString('en-IN')} to ${max.toLocaleString('en-IN')}.`);
  return n;
}

/** A percentage with at most two decimals. */
export function parsePercent(v: unknown, label: string, max: number): number {
  const n = blank(v) ? NaN : Number(v);
  if (!Number.isFinite(n) || n < 0 || n > max) throw new ModulePricingError(`${label}: enter 0 to ${max}%.`);
  return Math.round(n * 100) / 100;
}

/** Validates settings; fields that are missing keep their value in `current`. Pure. */
export function parseModulePricingSettings(raw: unknown, current: ModulePricingSettings = DEFAULT_MODULE_PRICING): ModulePricingSettings {
  const src = { ...current, ...(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) } as Record<keyof ModulePricingSettings, unknown>;
  return {
    userPricingEnabled: src.userPricingEnabled === true,
    userPrice: parsePrice(src.userPrice, 'Price per user'),
    minUsers: whole(src.minUsers, 'Minimum users', 1, MAX_USERS),
    storageEnabled: src.storageEnabled === true,
    storagePrice: parsePrice(src.storagePrice, 'Price per GB'),
    includedStorageGb: whole(src.includedStorageGb, 'Included storage', 0, MAX_STORAGE_GB),
    adminRuleEnabled: src.adminRuleEnabled === true,
    adminThreshold: parsePrice(src.adminThreshold, 'Free Administration from'),
    adminFee: parsePrice(src.adminFee, 'Administration fee')
  };
}

/* ------------------------------------ catalog ------------------------------------ */

export type ModulePriceStatus = 'active' | 'inactive';

/** A saved price (platform_module_prices). */
export interface ModulePriceRow {
  price: number;
  status: ModulePriceStatus;
  createdAt?: string | null;
  updatedAt?: string | null;
  updatedBy?: string;
}

export interface PricedModule {
  /** The sidebar module's key. */
  key: string;
  name: string;
  department: string;
  description: string;
  isAdmin: boolean;
  /** Part of every organization: it can't be turned off, so it is never charged. */
  included: boolean;
  /** ₹ per month; null = no price saved yet. */
  price: number | null;
  status: ModulePriceStatus;
  /** Modules it can't work without. */
  requires: string[];
  /** Why it can't be picked; null = it can. */
  blocked: string | null;
  updatedAt: string | null;
  updatedBy: string;
}

export interface ModulePricingCatalog {
  /** In menu order: by department, then the order inside it. */
  modules: PricedModule[];
  settings: ModulePricingSettings;
  yearlyDiscountPct: number;
  gstRate: number;
}

/** Joins the live modules with their saved prices. Pure. */
export function buildModuleCatalog(
  sections: readonly ScreenSection[],
  prices: ReadonlyMap<string, ModulePriceRow>,
  terms: Omit<ModulePricingCatalog, 'modules'>,
  descriptions: ReadonlyMap<string, string> = new Map()
): ModulePricingCatalog {
  const items = sections.flatMap((s) => s.items.map((i) => ({ ...i, department: s.label })));
  const modules = items.map((i): PricedModule => {
    const saved = prices.get(i.key);
    const included = i.moduleKey === null;
    const isAdmin = i.department === ADMIN_DEPARTMENT;
    const status = saved?.status ?? 'active';
    const price = included ? 0 : saved?.price ?? null;
    // Under the Administration rule the flat fee applies, so its modules need no price of their own.
    const needsPrice = !included && price === null && !(isAdmin && terms.settings.adminRuleEnabled);
    return {
      key: i.key,
      name: i.label,
      department: i.department,
      description: descriptions.get(i.key) ?? '',
      isAdmin,
      included,
      price,
      status: included ? 'active' : status,
      requires: i.requires,
      blocked: included ? null : status === 'inactive' ? 'Not available' : needsPrice ? 'Price on request' : null,
      updatedAt: saved?.updatedAt ?? null,
      updatedBy: saved?.updatedBy ?? ''
    };
  });
  // A module whose needs can't be picked can't be picked either.
  const byKey = new Map(modules.map((m) => [m.key, m]));
  const direct = new Map(modules.map((m) => [m.key, m.blocked]));
  for (const m of modules) {
    if (m.blocked || m.included) continue;
    for (const key of withRequired(items, [m.key])) {
      if (key !== m.key && direct.get(key)) {
        m.blocked = `Needs ${byKey.get(key)?.name ?? key}, which can’t be picked now`;
        break;
      }
    }
  }
  return { modules, ...terms };
}

/** What customers see: no inactive modules, and nothing about who edited a price. Pure. */
export function publicCatalog(catalog: ModulePricingCatalog): ModulePricingCatalog {
  return { ...catalog, modules: catalog.modules.filter((m) => m.status === 'active').map((m) => ({ ...m, updatedAt: null, updatedBy: '' })) };
}

export interface ModuleDepartment {
  name: string;
  modules: PricedModule[];
}

export function byDepartment(modules: readonly PricedModule[]): ModuleDepartment[] {
  const out = new Map<string, PricedModule[]>();
  for (const m of modules) out.set(m.department, [...(out.get(m.department) ?? []), m]);
  return [...out].map(([name, list]) => ({ name, modules: list }));
}

/** "Get all 18 Administration modules FREE when …", or null when the rule is off. Pure. */
export function adminOffer(catalog: ModulePricingCatalog): string | null {
  const count = catalog.modules.filter((m) => m.isAdmin).length;
  if (!catalog.settings.adminRuleEnabled || !count) return null;
  return `Get all ${count} ${ADMIN_DEPARTMENT} modules FREE when your monthly subscription reaches ${formatRupees(catalog.settings.adminThreshold)}.`;
}

/** The rates and module prices as text, for the site's chat assistant and the Markdown pages. Pure. */
export function pricingLines(catalog: ModulePricingCatalog, detailed = false): string {
  const { settings } = catalog;
  const lines = [
    settings.userPricingEnabled ? `- Users: ${formatRupees(settings.userPrice)} per user per month${settings.minUsers > 1 ? `, at least ${settings.minUsers} users` : ''}` : '- Users: no charge per user',
    settings.storageEnabled ? `- Storage: ${formatRupees(settings.storagePrice)} per GB per month${settings.includedStorageGb ? `, first ${settings.includedStorageGb} GB included` : ''}` : `- Storage: ${settings.includedStorageGb} GB included`
  ];
  const offer = adminOffer(catalog);
  if (offer) lines.push(`- Administration: ${offer}${settings.adminFee ? ` Below that, one fee of ${formatRupees(settings.adminFee)} a month.` : ''}`);
  if (detailed) {
    for (const d of byDepartment(catalog.modules.filter((m) => !(m.isAdmin && settings.adminRuleEnabled)))) {
      lines.push(`- ${d.name}: ${d.modules.map((m) => `${m.name} (${m.included ? 'included' : m.blocked ? m.blocked.toLowerCase() : m.price ? `${formatRupees(m.price)} a month` : 'free'})`).join(', ')}`);
    }
  } else {
    const prices = catalog.modules.filter((m) => !m.included && !m.blocked && !m.isAdmin && m.price).map((m) => m.price as number);
    if (prices.length) lines.unshift(`- Modules: ${formatRupees(Math.min(...prices))} to ${formatRupees(Math.max(...prices))} each per month; you pick only what you need`);
  }
  return lines.join('\n');
}

/* ----------------------------------- selection ----------------------------------- */

export interface ModuleSelection {
  modules: string[];
  users: number;
  storageGb: number;
  cycle: BillingCycle;
}

/** Picks modules (with what they need) or drops them (with what needs them). `also`: the others that changed. Pure. */
export function pickModules(catalog: ModulePricingCatalog, current: readonly string[], keys: readonly string[], on: boolean): { next: string[]; also: PricedModule[] } {
  const list = catalog.modules.filter((m) => !m.included);
  const byKey = new Map(list.map((m) => [m.key, m]));
  const affected = new Set<string>();
  const add = (key: string) => {
    const m = byKey.get(key);
    if (!m || affected.has(key) || (on && m.blocked)) return;
    affected.add(key);
    if (on) m.requires.forEach(add);
    else for (const other of list) if (other.requires.includes(key)) add(other.key);
  };
  keys.forEach(add);
  const had = new Set(current);
  const also = [...affected].filter((k) => !keys.includes(k) && had.has(k) !== on).map((k) => byKey.get(k) as PricedModule);
  return { next: list.filter((m) => (affected.has(m.key) ? on : had.has(m.key))).map((m) => m.key), also };
}

/**
 * The selection in a request body, checked against the catalog: repeats are
 * dropped, and a module that is unknown, switched off, unpriced or missing
 * something it needs is refused. Throws ModulePricingError. Pure.
 */
export function parseModuleSelection(catalog: ModulePricingCatalog, raw: unknown): ModuleSelection {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const byKey = new Map(catalog.modules.map((m) => [m.key, m]));
  const keys = [...new Set((Array.isArray(src.modules) ? src.modules : []).slice(0, 1000).filter((k): k is string => typeof k === 'string'))];
  const picked = new Set<string>();
  for (const key of keys) {
    const m = byKey.get(key);
    if (!m) throw new ModulePricingError('One of the selected modules is no longer available. Refresh the page and choose again.');
    if (m.included) continue;
    if (m.blocked) throw new ModulePricingError(`${m.name} can’t be selected: ${m.blocked}. Refresh the page and choose again.`);
    picked.add(key);
  }
  if (!picked.size) throw new ModulePricingError('Choose at least one module.');
  for (const key of picked) {
    const m = byKey.get(key) as PricedModule;
    const missing = m.requires.find((r) => !picked.has(r) && byKey.get(r)?.included === false);
    if (missing) throw new ModulePricingError(`${m.name} needs ${byKey.get(missing)?.name}. Select it too.`);
  }
  if (src.cycle !== 'monthly' && src.cycle !== 'yearly') throw new ModulePricingError('Choose monthly or yearly billing.');
  const { minUsers, storageEnabled, includedStorageGb } = catalog.settings;
  return {
    modules: catalog.modules.filter((m) => picked.has(m.key)).map((m) => m.key),
    users: whole(src.users, 'Users', minUsers, MAX_USERS),
    storageGb: storageEnabled ? Math.max(includedStorageGb, whole(src.storageGb, 'Storage (GB)', 0, MAX_STORAGE_GB)) : includedStorageGb,
    cycle: src.cycle
  };
}

/* ----------------------------------- calculator ----------------------------------- */

export interface BillModule {
  key: string;
  name: string;
  department: string;
  /** List price, ₹ per month. null = covered by the Administration fee. */
  price: number | null;
}

/** A priced subscription, kept as a snapshot with every request. Amounts in ₹. */
export interface ModuleBill {
  version: 1;
  cycle: BillingCycle;
  modules: BillModule[];
  moduleTotal: number;
  admin: {
    modules: BillModule[];
    /** fee: the flat fee; free: threshold reached; priced: rule off, own prices; none: nothing picked. */
    mode: 'fee' | 'free' | 'priced' | 'none';
    total: number;
    ruleEnabled: boolean;
    threshold: number;
    fee: number;
    /** Modules + users + storage: what is compared with the threshold. */
    qualifying: number;
    /** ₹ per month still needed for free Administration (0 when reached or the rule is off). */
    toFree: number;
  };
  users: { count: number; rate: number; total: number };
  storage: { gb: number; includedGb: number; chargedGb: number; rate: number; total: number };
  /** Monthly amount before the special discount. */
  monthlyGross: number;
  /** Agreed by the Platform for one organization; 0 for everyone else. */
  specialDiscount: number;
  monthlySubtotal: number;
  /** 1 or 12. */
  months: number;
  periodSubtotal: number;
  yearlyDiscountPct: number;
  yearlyDiscount: number;
  /** What GST is charged on. */
  taxable: number;
  gstRate: number;
  gst: number;
  total: number;
  /** Taxable amount per month (the discounted monthly price when paying yearly). */
  monthlyEquivalent: number;
  /** What paying yearly would save over 12 monthly payments, before GST. */
  yearlySaving: number;
}

/** What a selection costs. Unknown or blocked modules are ignored here; the server refuses them first. Pure. */
export function priceModules(catalog: ModulePricingCatalog, selection: ModuleSelection, discount: PriceDiscount | null = null): ModuleBill {
  const { settings } = catalog;
  const wanted = new Set(selection.modules);
  const picked = catalog.modules.filter((m) => wanted.has(m.key) && !m.included && !m.blocked);
  const line = (m: PricedModule): BillModule => ({ key: m.key, name: m.name, department: m.department, price: m.isAdmin && settings.adminRuleEnabled ? null : m.price });
  const modules = picked.filter((m) => !m.isAdmin).map(line);
  const admin = picked.filter((m) => m.isAdmin).map(line);
  const sum = (list: BillModule[]) => list.reduce((n, m) => n + toPaise(m.price ?? 0), 0);

  const users = Math.max(settings.minUsers, Math.min(MAX_USERS, Math.floor(selection.users) || 0));
  const userRate = settings.userPricingEnabled ? settings.userPrice : 0;
  const gb = settings.storageEnabled ? Math.max(settings.includedStorageGb, Math.min(MAX_STORAGE_GB, Math.floor(selection.storageGb) || 0)) : settings.includedStorageGb;
  const chargedGb = gb - settings.includedStorageGb;

  const moduleP = sum(modules);
  const userP = users * toPaise(userRate);
  const storageP = chargedGb * toPaise(settings.storagePrice);
  const qualifyingP = moduleP + userP + storageP;
  const thresholdP = toPaise(settings.adminThreshold);
  const reached = qualifyingP >= thresholdP;
  const mode = settings.adminRuleEnabled ? (reached ? 'free' : admin.length ? 'fee' : 'none') : admin.length ? 'priced' : 'none';
  const adminP = mode === 'fee' ? toPaise(settings.adminFee) : mode === 'priced' ? sum(admin) : 0;

  const grossP = qualifyingP + adminP;
  const specialP = discountPaise(grossP, discount);
  const monthlyP = grossP - specialP;
  const charges = cycleCharges(monthlyP, selection.cycle, catalog.yearlyDiscountPct);
  const taxP = gstPaise(charges.taxablePaise, catalog.gstRate);
  return {
    version: 1,
    cycle: selection.cycle,
    modules,
    moduleTotal: fromPaise(moduleP),
    admin: {
      modules: admin,
      mode,
      total: fromPaise(adminP),
      ruleEnabled: settings.adminRuleEnabled,
      threshold: settings.adminThreshold,
      fee: settings.adminFee,
      qualifying: fromPaise(qualifyingP),
      toFree: settings.adminRuleEnabled && !reached ? fromPaise(thresholdP - qualifyingP) : 0
    },
    users: { count: users, rate: userRate, total: fromPaise(userP) },
    storage: { gb, includedGb: settings.includedStorageGb, chargedGb, rate: settings.storagePrice, total: fromPaise(storageP) },
    monthlyGross: fromPaise(grossP),
    specialDiscount: fromPaise(specialP),
    monthlySubtotal: fromPaise(monthlyP),
    months: charges.months,
    periodSubtotal: fromPaise(charges.subtotalPaise),
    yearlyDiscountPct: catalog.yearlyDiscountPct,
    yearlyDiscount: fromPaise(charges.annualDiscountPaise),
    taxable: fromPaise(charges.taxablePaise),
    gstRate: catalog.gstRate,
    gst: fromPaise(taxP),
    total: fromPaise(charges.taxablePaise + taxP),
    monthlyEquivalent: fromPaise(Math.round(charges.taxablePaise / charges.months)),
    yearlySaving: fromPaise(cycleCharges(monthlyP, 'yearly', catalog.yearlyDiscountPct).annualDiscountPaise)
  };
}

/** Label / value rows of a bill, in the order it is worked out: summaries, emails, review pages. Pure. */
export function billRows(bill: ModuleBill): [string, string][] {
  const n = (v: number) => v.toLocaleString('en-IN');
  const { admin, users, storage } = bill;
  const adminText =
    admin.mode === 'free'
      ? `FREE (${formatRupees(admin.threshold)} a month reached)`
      : admin.mode === 'none'
        ? 'None picked'
        : formatRupees(admin.total);
  return [
    [`Modules (${n(bill.modules.length)})`, formatRupees(bill.moduleTotal)],
    [`Users (${n(users.count)} × ${formatRupees(users.rate)})`, formatRupees(users.total)],
    [`Storage (${n(storage.gb)} GB${storage.includedGb ? `, ${n(storage.includedGb)} GB included` : ''} × ${formatRupees(storage.rate)})`, formatRupees(storage.total)],
    [`${ADMIN_DEPARTMENT} (${n(admin.modules.length)})`, adminText],
    ...(bill.specialDiscount ? ([['Special discount', `−${formatRupees(bill.specialDiscount)}`]] as [string, string][]) : []),
    ['Monthly subtotal', formatRupees(bill.monthlySubtotal)],
    ...(bill.cycle === 'yearly'
      ? ([
          ['× 12 months', formatRupees(bill.periodSubtotal)],
          [`Yearly discount (${bill.yearlyDiscountPct}%)`, `−${formatRupees(bill.yearlyDiscount)}`]
        ] as [string, string][])
      : []),
    [`GST (${bill.gstRate}%)`, formatRupees(bill.gst)],
    [`Payable per ${bill.cycle === 'yearly' ? 'year' : 'month'}`, formatRupees(bill.total)]
  ];
}

/* --------------------------------- starting prices --------------------------------- */

/**
 * First-time prices: what a commercial module sells for today, shared equally
 * between its sidebar modules and rounded to ₹10. A commercial module with no
 * price today gets none here, and shows "Price on request" until the Platform
 * sets one — it is never given away by accident. Pure.
 */
export function startingModulePrices(sections: readonly ScreenSection[], commercialPrices: ReadonlyMap<string, number>): Map<string, number> {
  const groups = new Map<string, string[]>();
  for (const i of sections.flatMap((s) => s.items)) if (i.moduleKey) groups.set(i.moduleKey, [...(groups.get(i.moduleKey) ?? []), i.key]);
  const out = new Map<string, number>();
  for (const [moduleKey, keys] of groups) {
    const price = commercialPrices.get(moduleKey);
    if (price === undefined) continue;
    const each = price > 0 ? Math.max(10, Math.round(price / keys.length / 10) * 10) : 0;
    for (const key of keys) out.set(key, each);
  }
  return out;
}
