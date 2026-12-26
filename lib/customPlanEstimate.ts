import type { Plan } from './plans';
import type { PublicFeature } from './publicPricing';
import { CUSTOM_PLAN_FREE_FEATURES, tierMultiplier, type BillingCycle, type MultiplierTier } from './platform/subscriptionPricing';

// The custom (Enterprise) plan estimate on /pricing, from the listed prices:
// each picked feature × the employee multiplier (base price above the last
// tier) + storage. Of the features with no price of their own, one per
// department is free (CUSTOM_PLAN_FREE_FEATURES); the rest cost the cheapest
// feature price until the paid features reach the cheapest plan's price.
// Pure: the pricing page shows it, and a quotation request stores it again
// on the server from the same catalog.

const paise = (n: number) => Math.round(n * 100) / 100;
const ALWAYS_FREE = new Set<string>(CUSTOM_PLAN_FREE_FEATURES);

export interface CustomPlanCatalog {
  plans: Pick<Plan, 'name' | 'monthlyPrice'>[];
  features: PublicFeature[];
  tiers: MultiplierTier[];
  annualDiscountPct: number;
  gstRate: number;
  storagePricePerGb: number;
}

export interface CustomPlanLine {
  key: string;
  name: string;
  /** ₹ per month before the multiplier (0 = free). */
  base: number;
  /** ₹ per month after the multiplier. */
  amount: number;
  from: boolean;
  /** A feature with no price of its own (in every plan). */
  basic: boolean;
}

export interface CustomPlanEstimate {
  lines: CustomPlanLine[];
  storageGb: number;
  storage: number;
  monthly: number;
  annual: number;
  annualDiscount: number;
  gst: number;
  total: number;
  /** The multiplier applied (1 above the last tier). */
  mult: number;
  /** null = above the last tier: quoted. */
  tierMultiplier: number | null;
  tierLabel: string;
  /** Paid features reached the cheapest plan: basic features are free. */
  waived: boolean;
}

/** Price of a basic feature: the cheapest feature price (not a starting price). */
export function basicFeaturePrice(features: PublicFeature[]): number {
  const prices = features.filter((f) => f.price !== null && f.price > 0 && !f.priceFrom).map((f) => f.price as number);
  return prices.length ? Math.min(...prices) : 499;
}

/** The cheapest priced plan, or null. */
export function cheapestPlan<P extends Pick<Plan, 'monthlyPrice'>>(plans: P[]): P | null {
  return plans.filter((p) => p.monthlyPrice !== null && p.monthlyPrice > 0).sort((a, b) => a.monthlyPrice! - b.monthlyPrice!)[0] ?? null;
}

export function isAlwaysFreeFeature(key: string): boolean {
  return ALWAYS_FREE.has(key);
}

export function estimateCustomPlan(
  catalog: CustomPlanCatalog,
  input: { employees: number; cycle: BillingCycle; selected: readonly string[]; storageGb: number }
): CustomPlanEstimate {
  const tier = tierMultiplier(catalog.tiers, input.employees);
  const mult = tier.multiplier ?? 1;
  const basicPrice = basicFeaturePrice(catalog.features);
  const starterPrice = cheapestPlan(catalog.plans)?.monthlyPrice ?? null;
  const picked = catalog.features.filter((f) => input.selected.includes(f.key) && (f.price !== null || f.inEveryPlan));
  const paid = paise(picked.reduce((t, f) => t + (f.price ?? 0) * mult, 0));
  const waived = starterPrice !== null && paid >= starterPrice;
  const lines = picked.map((f): CustomPlanLine => {
    const basic = f.price === null;
    const unit = !basic ? f.price! : ALWAYS_FREE.has(f.key) || waived ? 0 : basicPrice;
    return { key: f.key, name: f.name, base: unit, amount: paise(unit * mult), from: f.priceFrom, basic };
  });
  const storageGb = Math.max(0, Math.floor(input.storageGb) || 0);
  const storage = paise(storageGb * catalog.storagePricePerGb);
  const monthly = paise(lines.reduce((t, l) => t + l.amount, 0) + storage);
  const annual = paise(monthly * 12);
  const annualDiscount = paise((annual * catalog.annualDiscountPct) / 100);
  const beforeGst = input.cycle === 'yearly' ? paise(annual - annualDiscount) : monthly;
  const gst = paise((beforeGst * catalog.gstRate) / 100);
  return {
    lines,
    storageGb,
    storage,
    monthly,
    annual,
    annualDiscount,
    gst,
    total: paise(beforeGst + gst),
    mult,
    tierMultiplier: tier.multiplier,
    tierLabel: tier.label,
    waived
  };
}
