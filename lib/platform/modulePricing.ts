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
//   first bill = payable + installation + GST on it
//
// Installation is charged once per organization, at one of two prices: on the
// MatrixIQ cloud, or with the customer's own database and storage
// (on-premise), which then has no storage charge and, after some years, an
// annual maintenance charge (AMC). The AMC is only stated, never billed here.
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
  /** ₹ once, before GST. 0 = no installation charge. */
  installationCloud: number;
  /** ₹ once, before GST, instead of the cloud one. */
  installationOnPrem: number;
  /** Annual maintenance with the customer's own database and storage: % of its installation charge. 0 = none. */
  amcPct: number;
  /** Years without AMC. */
  amcAfterYears: number;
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
  adminFee: 1000,
  installationCloud: 25000,
  installationOnPrem: 75000,
  amcPct: 20,
  amcAfterYears: 2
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
    adminFee: parsePrice(src.adminFee, 'Administration fee'),
    installationCloud: parsePrice(src.installationCloud, 'Installation on the MatrixIQ cloud'),
    installationOnPrem: parsePrice(src.installationOnPrem, 'Installation with own database and storage'),
    amcPct: parsePercent(src.amcPct, 'AMC', 100),
    amcAfterYears: whole(src.amcAfterYears, 'AMC starts after', 0, 20)
  };
}

/* ------------------------------------ hosting ------------------------------------ */

/** Where an organization's database and files are kept. */
export type Hosting = 'cloud' | 'onprem';
export const HOSTINGS: readonly Hosting[] = ['cloud', 'onprem'];
export const HOSTING_LABEL: Record<Hosting, string> = { cloud: 'MatrixIQ cloud', onprem: 'Own database and storage (on-premise)' };

/** The installation charge for it, ₹ once before GST. Pure. */
export const installationPrice = (settings: ModulePricingSettings, hosting: Hosting): number => (hosting === 'onprem' ? settings.installationOnPrem : settings.installationCloud);

/** Annual maintenance for the customer's own database and storage. Amounts in ₹. */
export interface BillAmc {
  /** % of the installation charge, a year. */
  pct: number;
  afterYears: number;
  /** Before GST. */
  amount: number;
}

/** null = there is none for this hosting. Pure. */
export function amcFor(settings: ModulePricingSettings, hosting: Hosting): BillAmc | null {
  const amount = fromPaise(Math.round((toPaise(settings.installationOnPrem) * settings.amcPct) / 100));
  return hosting === 'onprem' && amount > 0 ? { pct: settings.amcPct, afterYears: settings.amcAfterYears, amount } : null;
}

/** "20% of the installation charge a year (₹15,000 + GST), after year 2". Pure. */
export function amcText(amc: BillAmc): string {
  return `${amc.pct}% of the installation charge a year (${formatRupees(amc.amount)} + GST), ${amc.afterYears ? `after year ${amc.afterYears}` : 'from the first year'}`;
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
  const once = (h: Hosting) => (installationPrice(settings, h) ? `${formatRupees(installationPrice(settings, h))} once` : 'no charge');
  lines.push(`- Installation: ${once('cloud')} on the MatrixIQ cloud; ${once('onprem')} with your own database and storage (on-premise), which then has no storage charge`);
  const amc = amcFor(settings, 'onprem');
  if (amc) lines.push(`- Annual maintenance (AMC), only with your own database and storage: ${amcText(amc)}`);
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
  /** 0 with the customer's own storage. */
  storageGb: number;
  cycle: BillingCycle;
  hosting: Hosting;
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
  // A page opened before there was a choice sends none: that was the MatrixIQ cloud.
  const hosting = (src.hosting ?? 'cloud') as Hosting;
  if (!HOSTINGS.includes(hosting)) throw new ModulePricingError('Choose where the database and storage are kept.');
  const { minUsers, storageEnabled, includedStorageGb } = catalog.settings;
  return {
    modules: catalog.modules.filter((m) => picked.has(m.key)).map((m) => m.key),
    users: whole(src.users, 'Users', minUsers, MAX_USERS),
    storageGb: hosting === 'onprem' ? 0 : storageEnabled ? Math.max(includedStorageGb, whole(src.storageGb, 'Storage (GB)', 0, MAX_STORAGE_GB)) : includedStorageGb,
    cycle: src.cycle,
    hosting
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

/** The one-time installation charge of a bill. Amounts in ₹. */
export interface BillInstallation {
  /** Before GST; 0 = nothing to charge. */
  amount: number;
  /** The organization already has it, so it isn't charged again. */
  installed: boolean;
  /** GST and total of the first month or year, with the installation in it. */
  firstGst: number;
  firstTotal: number;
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
  /** Every month or year, with GST. The installation is not in it. */
  total: number;
  /* The next three are missing on bills saved before there was an installation charge. */
  hosting?: Hosting;
  installation?: BillInstallation;
  amc?: BillAmc | null;
  /** Taxable amount per month (the discounted monthly price when paying yearly). */
  monthlyEquivalent: number;
  /** What paying yearly would save over 12 monthly payments, before GST. */
  yearlySaving: number;
}

/**
 * What a selection costs. Unknown or blocked modules are ignored here; the
 * server refuses them first. `installed`: the hostings the organization
 * already has (lib/platform/installationCharge.ts); empty for a new customer. Pure.
 */
export function priceModules(catalog: ModulePricingCatalog, selection: ModuleSelection, discount: PriceDiscount | null = null, installed: readonly Hosting[] = []): ModuleBill {
  const { settings } = catalog;
  const { hosting } = selection;
  const ownStorage = hosting === 'onprem';
  const wanted = new Set(selection.modules);
  const picked = catalog.modules.filter((m) => wanted.has(m.key) && !m.included && !m.blocked);
  const line = (m: PricedModule): BillModule => ({ key: m.key, name: m.name, department: m.department, price: m.isAdmin && settings.adminRuleEnabled ? null : m.price });
  const modules = picked.filter((m) => !m.isAdmin).map(line);
  const admin = picked.filter((m) => m.isAdmin).map(line);
  const sum = (list: BillModule[]) => list.reduce((n, m) => n + toPaise(m.price ?? 0), 0);

  const users = Math.max(settings.minUsers, Math.min(MAX_USERS, Math.floor(selection.users) || 0));
  const userRate = settings.userPricingEnabled ? settings.userPrice : 0;
  const includedGb = ownStorage ? 0 : settings.includedStorageGb;
  const gb = ownStorage ? 0 : settings.storageEnabled ? Math.max(includedGb, Math.min(MAX_STORAGE_GB, Math.floor(selection.storageGb) || 0)) : includedGb;
  const chargedGb = gb - includedGb;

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
  const isInstalled = installed.includes(hosting);
  const installationP = isInstalled ? 0 : toPaise(installationPrice(settings, hosting));
  const firstTaxP = gstPaise(charges.taxablePaise + installationP, catalog.gstRate);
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
    storage: { gb, includedGb, chargedGb, rate: settings.storagePrice, total: fromPaise(storageP) },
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
    hosting,
    installation: { amount: fromPaise(installationP), installed: isInstalled, firstGst: fromPaise(firstTaxP), firstTotal: fromPaise(charges.taxablePaise + installationP + firstTaxP) },
    amc: amcFor(settings, hosting),
    monthlyEquivalent: fromPaise(Math.round(charges.taxablePaise / charges.months)),
    yearlySaving: fromPaise(cycleCharges(monthlyP, 'yearly', catalog.yearlyDiscountPct).annualDiscountPaise)
  };
}

/** "50 GB storage", or that the customer uses their own. Pure. */
export const storageText = (bill: ModuleBill): string => (bill.hosting === 'onprem' ? 'own database and storage' : `${bill.storage.gb.toLocaleString('en-IN')} GB storage`);

/** What the installation adds to the first bill, with GST, ₹. Pure. */
export const installationWithGst = (bill: ModuleBill): number => (bill.installation?.amount ? fromPaise(toPaise(bill.installation.firstTotal) - toPaise(bill.total)) : 0);

/** "₹2,360 per month including GST, plus ₹29,500 once for installation". Pure. */
export function payableText(bill: ModuleBill): string {
  const once = installationWithGst(bill);
  return `${formatRupees(bill.total)} per ${bill.cycle === 'yearly' ? 'year' : 'month'} including GST${once ? `, plus ${formatRupees(once)} once for installation` : ''}`;
}

/** Label / value rows of a bill, in the order it is worked out: summaries, emails, review pages. Pure. */
export function billRows(bill: ModuleBill): [string, string][] {
  const n = (v: number) => v.toLocaleString('en-IN');
  const { admin, users, storage, installation, amc } = bill;
  const period = bill.cycle === 'yearly' ? 'year' : 'month';
  const adminText =
    admin.mode === 'free'
      ? `FREE (${formatRupees(admin.threshold)} a month reached)`
      : admin.mode === 'none'
        ? 'None picked'
        : formatRupees(admin.total);
  return [
    [`Modules (${n(bill.modules.length)})`, formatRupees(bill.moduleTotal)],
    [`Users (${n(users.count)} × ${formatRupees(users.rate)})`, formatRupees(users.total)],
    bill.hosting === 'onprem'
      ? ['Storage', 'Customer’s own, no charge']
      : [`Storage (${n(storage.gb)} GB${storage.includedGb ? `, ${n(storage.includedGb)} GB included` : ''} × ${formatRupees(storage.rate)})`, formatRupees(storage.total)],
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
    [`Payable per ${period}`, formatRupees(bill.total)],
    ...(installation?.amount
      ? ([
          ['Installation (one time, before GST)', formatRupees(installation.amount)],
          [`Payable for the first ${period}, with installation and GST`, formatRupees(installation.firstTotal)]
        ] as [string, string][])
      : []),
    ...(amc ? ([['Annual maintenance (AMC)', amcText(amc)]] as [string, string][]) : [])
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
