import { publicPricingCatalog } from './publicPricing';
import { estimateCustomPlan, isAlwaysFreeFeature } from './customPlanEstimate';
import { formatRupees, priceToJson, type BillingCycle } from './platform/subscriptionPricing';
import { loadPricingCatalog, quoteSelection } from './platform/subscriptionStore';

// "Request a quotation" from /pricing: the choice made there (plan,
// employees, cycle, features, storage) travels with the demo form. Only keys
// and numbers come from the browser; names and prices are looked up and
// worked out again here, from the same catalog the pricing page shows, so a
// lead never stores a price the visitor typed.

export interface QuoteRequestSelection {
  planId: string;
  employees: number;
  cycle: BillingCycle;
  features: string[];
  /** Custom plan only. */
  storageGb: number | null;
}

export interface QuoteRequestSummary {
  planName: string;
  custom: boolean;
  /** Label / value rows for the lead note and the email. */
  rows: [string, string][];
  /** Short figure, e.g. "₹12,400/month (estimate)". */
  budget: string;
  /** Monthly subtotal or estimate, ₹ (before GST); null when it could not be priced. */
  monthly: number | null;
  /** Everything that was picked and how it was priced (missing on requests saved before it existed). */
  detail?: QuoteRequestDetail;
}

/** One picked feature as priced: base × multiplier = amount (₹ / month). */
export interface QuoteDetailLine {
  key: string;
  name: string;
  group: string;
  base: number;
  multiplier: number;
  amount: number;
  /** "Free (one per department)", "starting price", … */
  note: string;
}

export interface QuoteRequestDetail {
  planId: string;
  planName: string;
  custom: boolean;
  /** Plan list price, ₹ / month (null = custom). */
  planListPrice: number | null;
  includedEmployees: number | null;
  extraEmployeePrice: number | null;
  planStorageGb: number | null;
  employees: number;
  extraEmployees: number;
  /** Extra employees × rate, ₹ / month. */
  overage: number;
  cycle: BillingCycle;
  tierLabel: string;
  /** null = above the last tier (quoted). */
  multiplier: number | null;
  /** Features that come with the plan (standard plans). */
  included: { key: string; name: string; group: string }[];
  /** Features the visitor picked. */
  features: QuoteDetailLine[];
  storage: { gb: number; rate: number; amount: number } | null;
  /** Plan price in the total, ₹ / month. */
  planAmount: number;
  monthlyDiscount: number;
  monthly: number;
  annual: number;
  annualDiscountPct: number;
  annualDiscount: number;
  gstRate: number;
  gst: number;
  /** Payable per month or per year (cycle), incl. GST. */
  total: number;
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** The selection from a request body, or null when there is none. Pure. */
export function parseQuoteRequest(raw: unknown): QuoteRequestSelection | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const planId = str(src.planId, 40);
  if (!planId) return null;
  const employees = Math.floor(Number(src.employees));
  const keys = Array.isArray(src.features) ? src.features : typeof src.features === 'string' ? src.features.split(',') : [];
  const storage = Math.floor(Number(src.storageGb));
  return {
    planId,
    employees: Number.isFinite(employees) && employees >= 1 ? Math.min(employees, 100_000) : 1,
    cycle: src.cycle === 'yearly' ? 'yearly' : 'monthly',
    features: [...new Set(keys.filter((k): k is string => typeof k === 'string').map((k) => k.trim().slice(0, 80)).filter(Boolean))].slice(0, 60),
    storageGb: Number.isFinite(storage) && storage >= 0 ? Math.min(storage, 100_000) : null
  };
}

/** What the visitor chose and what it costs, from today's catalog. null when the plan is not on offer. */
export async function summarizeQuoteRequest(sel: QuoteRequestSelection): Promise<QuoteRequestSummary | null> {
  const catalog = await publicPricingCatalog();
  const plan = catalog.plans.find((p) => p.id === sel.planId);
  if (!plan) return null;
  const known = new Map(catalog.features.map((f) => [f.key, f]));
  const features = sel.features.filter((k) => known.has(k));
  const per = sel.cycle === 'yearly' ? 'year' : 'month';
  const rows: [string, string][] = [
    ['Plan', plan.monthlyPrice === null ? `${plan.name} (custom)` : plan.name],
    ['Employees', sel.employees.toLocaleString('en-IN')],
    ['Billing', sel.cycle === 'yearly' ? 'Yearly' : 'Monthly']
  ];

  if (plan.monthlyPrice === null) {
    const est = estimateCustomPlan(catalog, { employees: sel.employees, cycle: sel.cycle, selected: features, storageGb: sel.storageGb ?? 0 });
    rows.push(
      ['Features', est.lines.length ? est.lines.map((l) => `${l.name} — ${l.amount > 0 ? `${formatRupees(l.amount)}${l.from ? '+' : ''}` : 'Free'}`).join('\n') : 'None picked'],
      ['Storage', `${est.storageGb.toLocaleString('en-IN')} GB — ${formatRupees(est.storage)}`],
      ['Add-on multiplier', est.tierMultiplier === null ? `Quoted (${est.tierLabel})` : `${est.tierMultiplier}× (${est.tierLabel})`],
      ['Monthly estimate', formatRupees(est.monthly)],
      [`Estimated total per ${per}`, `${formatRupees(est.total)} incl. GST`]
    );
    const detail: QuoteRequestDetail = {
      planId: plan.id,
      planName: plan.name,
      custom: true,
      planListPrice: null,
      includedEmployees: null,
      extraEmployeePrice: null,
      planStorageGb: null,
      employees: sel.employees,
      extraEmployees: 0,
      overage: 0,
      cycle: sel.cycle,
      tierLabel: est.tierLabel,
      multiplier: est.tierMultiplier,
      included: [],
      features: est.lines.map((l) => ({
        key: l.key,
        name: l.name,
        group: known.get(l.key)?.group ?? '',
        base: l.base,
        multiplier: est.mult,
        amount: l.amount,
        note:
          l.amount > 0
            ? l.from ? 'Starting price' : l.basic ? 'Basic feature' : ''
            : l.basic && isAlwaysFreeFeature(l.key) ? 'Free (one per department)' : l.basic ? 'Free (other features above the cheapest plan)' : 'Free'
      })),
      storage: { gb: est.storageGb, rate: catalog.storagePricePerGb, amount: est.storage },
      planAmount: 0,
      monthlyDiscount: 0,
      monthly: est.monthly,
      annual: est.annual,
      annualDiscountPct: catalog.annualDiscountPct,
      annualDiscount: est.annualDiscount,
      gstRate: catalog.gstRate,
      gst: est.gst,
      total: est.total
    };
    return { planName: plan.name, custom: true, rows, budget: `${formatRupees(est.monthly)}/month (estimate)`, monthly: est.monthly, detail };
  }

  const addOns = features.filter((k) => !plan.modules.includes(k as (typeof plan.modules)[number]));
  if (addOns.length) rows.push(['Add-on features', addOns.map((k) => known.get(k)!.name).join(', ')]);
  try {
    const quote = priceToJson(
      quoteSelection(await loadPricingCatalog(), { planId: plan.id, employees: sel.employees, cycle: sel.cycle, addOnKeys: addOns }, true)
    );
    rows.push(['Monthly subtotal', formatRupees(quote.monthlySubtotal)], [`Total per ${per}`, `${formatRupees(quote.due.total)} incl. GST`]);
    const detail: QuoteRequestDetail = {
      planId: plan.id,
      planName: plan.name,
      custom: false,
      planListPrice: plan.monthlyPrice,
      includedEmployees: plan.includedUsers,
      extraEmployeePrice: plan.extraUserPrice,
      planStorageGb: plan.storageGb,
      employees: sel.employees,
      extraEmployees: quote.extraEmployees,
      overage: quote.overage,
      cycle: sel.cycle,
      tierLabel: quote.tierLabel,
      multiplier: quote.multiplier,
      included: plan.modules.map((k) => ({ key: k, name: known.get(k)?.name ?? k, group: known.get(k)?.group ?? '' })),
      features: quote.lines
        .filter((l) => l.kind === 'addon')
        .map((l) => ({
          key: l.key,
          name: known.get(l.key)?.name ?? l.description,
          group: known.get(l.key)?.group ?? '',
          base: l.base ?? l.unit,
          multiplier: l.multiplier ?? 1,
          amount: l.amount,
          note: known.get(l.key)?.priceFrom ? 'Starting price' : ''
        })),
      storage: null,
      planAmount: quote.plan,
      monthlyDiscount: quote.monthlyDiscount,
      monthly: quote.monthlySubtotal,
      annual: quote.annualSubtotal,
      annualDiscountPct: quote.annualDiscountPct,
      annualDiscount: quote.annualDiscount,
      gstRate: quote.gstRate,
      gst: quote.due.gst,
      total: quote.due.total
    };
    return { planName: plan.name, custom: false, rows, budget: `${formatRupees(quote.monthlySubtotal)}/month`, monthly: quote.monthlySubtotal, detail };
  } catch (error) {
    console.warn('[quote-request] could not price the selection', error instanceof Error ? error.message : error);
    return { planName: plan.name, custom: false, rows, budget: '', monthly: null };
  }
}
