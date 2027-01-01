import { CUSTOM_PLAN_FREE_FEATURES } from './subscriptionPricing';
import { getAddOns } from './pricing';
import type { AddOnItem } from './pricingShared';

/**
 * What each commercial module sells for on its own today, used once to fill in
 * the first module prices. The same rule as the custom plan that was on
 * /pricing: Leads, Projects and Attendance free, and a feature that was in
 * every plan costs the cheapest feature price. Pure.
 */
export function commercialPrices(items: readonly Pick<AddOnItem, 'key' | 'kind' | 'unitPrice' | 'priced'>[]): Map<string, number> {
  const features = items.filter((i) => i.kind === 'feature');
  const sold = features.filter((i) => i.priced !== false).map((i) => i.unitPrice);
  const basic = sold.length ? Math.min(...sold) : null;
  const free: readonly string[] = CUSTOM_PLAN_FREE_FEATURES;
  const out = new Map<string, number>();
  for (const i of features) {
    if (i.priced !== false) out.set(i.key, i.unitPrice);
    else if (free.includes(i.key)) out.set(i.key, 0);
    else if (basic !== null) out.set(i.key, basic);
  }
  return out;
}

export async function listAddOnsForSeed(): Promise<Map<string, number>> {
  return commercialPrices((await getAddOns()).items);
}
