import { ALL_MODULES, PLANS, type Plan, type PlanId } from './plans';
import { listPlatformPlans, type PlatformPlan } from './platform/planStore';
import { loadPricingCatalog } from './platform/subscriptionStore';
import { listAddOns, mergeAddOnCatalog, mergePricingModel, type PricingModel } from './platform/pricingShared';
import { DEFAULT_PRICING_RULES, type MultiplierTier } from './platform/subscriptionPricing';
import { publicCatalog, type ModulePricingCatalog } from './platform/modulePricing';
import { loadModulePricingOrNull } from './platform/modulePricingStore';

// publicModulePricing() is what the website shows: individual modules, set in
// Platform → Pricing (lib/platform/modulePricing.ts).
//
// The rest is the fixed plans MatrixIQ was sold as before, still used by the
// sales quotation builder (/api/quotation/matrixiq-plans): every plan
// marked public and active, in the Platform's order, with its saved name,
// tagline, prices, limits and modules. The built-in plan of the same id only
// supplies what the Platform does not store (support level, "most popular").
// If the plans cannot be read at all, the built-in list is shown instead.

/** What visitors can pick and what it costs; null when prices can't be read. */
export async function publicModulePricing(): Promise<ModulePricingCatalog | null> {
  const catalog = await loadModulePricingOrNull();
  return catalog && publicCatalog(catalog);
}

const moduleName = new Map(ALL_MODULES.map((m) => [m.key, m.name]));

function usersLine(users: number | null): string {
  return users === null ? 'Unlimited users' : `Up to ${users.toLocaleString('en-IN')} users`;
}

/** Highlights from the saved data, so they can never contradict the plan's own numbers. */
function highlights(plan: PlatformPlan, previous: PlatformPlan | undefined): string[] {
  const out = [usersLine(plan.limits.users ?? plan.included_users)];
  const prevModules = new Set(previous?.modules ?? []);
  const isSuperset = previous && previous.modules.every((m) => plan.modules.includes(m));
  if (isSuperset) out.push(`Everything in ${previous.name}`);
  const added = plan.modules.filter((m) => !(isSuperset && prevModules.has(m))).map((m) => moduleName.get(m) ?? m);
  if (added.length) out.push(added.slice(0, 3).join(', ') + (added.length > 3 ? ` + ${added.length - 3} more` : ''));
  const storage = plan.limits.storageGb;
  out.push(storage === null || storage === undefined ? 'Custom file storage' : `${storage} GB file storage`);
  return out;
}

export function toPublicPlans(saved: PlatformPlan[]): Plan[] {
  const builtIn = new Map(PLANS.map((p) => [p.id as string, p]));
  const shown = saved.filter((p) => p.is_public && p.is_active).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
  const plans = shown.map((p, i): Plan => {
    const base = builtIn.get(p.id);
    const users = p.limits.users !== undefined ? p.limits.users : p.included_users;
    return {
      id: p.id as PlanId,
      name: p.name,
      tagline: p.tagline,
      monthlyPrice: p.price_monthly,
      yearlyPrice: p.price_yearly,
      includedUsers: users ?? null,
      extraUserPrice: p.extra_user_price,
      storageGb: p.limits.storageGb ?? null,
      maxDepartments: p.limits.departments ?? null,
      modules: p.modules,
      support: base?.support ?? (p.price_monthly === null ? 'Dedicated account manager' : 'Email support'),
      highlights: highlights(p, shown[i - 1]),
      featured: base?.featured
    };
  });
  // Exactly one "most popular" card: the built-in pick if it is still shown,
  // otherwise the middle plan.
  if (plans.length > 1 && !plans.some((p) => p.featured)) plans[Math.floor((plans.length - 1) / 2)].featured = true;
  return plans;
}

export async function publicPricingPlans(): Promise<Plan[]> {
  try {
    const plans = toPublicPlans(await listPlatformPlans());
    return plans.length ? plans : PLANS;
  } catch {
    return PLANS;
  }
}

/** A feature as the public calculator shows it. Prices are for display; the quote API prices again on the server. */
export interface PublicFeature {
  key: string;
  name: string;
  description: string;
  group: string;
  /** Base price per month, before the employee multiplier. null = in every plan, not sold alone. */
  price: number | null;
  priceFrom: boolean;
  /** In every plan, no price of its own (free when picked on a custom plan). */
  inEveryPlan: boolean;
}

export interface PublicPricingCatalog {
  plans: Plan[];
  features: PublicFeature[];
  tiers: MultiplierTier[];
  annualDiscountPct: number;
  gstRate: number;
  /** Custom plan storage, ₹ per GB per month: the pricing model's storage cost + margin. */
  storagePricePerGb: number;
}

/** Storage price per GB per month: cost per GB + the margin, to the paisa. Pure. */
export function storagePricePerGb(model: PricingModel): number {
  return Math.ceil(model.storagePerGbInr * (1 + model.marginPct / 100) * 100) / 100;
}

/** Plans, feature prices, multipliers, annual discount and GST for /pricing; the built-in defaults when the Platform can't be read. */
export async function publicPricingCatalog(): Promise<PublicPricingCatalog> {
  const featuresOf = (items: ReturnType<typeof listAddOns>): PublicFeature[] =>
    items
      .filter((i) => i.kind === 'feature')
      .map((i) => ({ key: i.key, name: i.name, description: i.description, group: i.group, price: i.active ? i.unitPrice : null, priceFrom: !!i.priceFrom, inEveryPlan: i.priced === false }));
  try {
    const catalog = await loadPricingCatalog();
    const plans = toPublicPlans(catalog.plans);
    return {
      plans: plans.length ? plans : PLANS,
      features: featuresOf(catalog.addOns),
      tiers: catalog.rules.tiers,
      annualDiscountPct: catalog.rules.annualDiscountPct,
      gstRate: catalog.gstRate,
      storagePricePerGb: storagePricePerGb(catalog.model ?? mergePricingModel(null))
    };
  } catch {
    return {
      plans: PLANS,
      features: featuresOf(listAddOns(mergePricingModel(null), mergeAddOnCatalog(null))),
      tiers: DEFAULT_PRICING_RULES.tiers,
      annualDiscountPct: DEFAULT_PRICING_RULES.annualDiscountPct,
      gstRate: 18,
      storagePricePerGb: storagePricePerGb(mergePricingModel(null))
    };
  }
}
