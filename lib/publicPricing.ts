import { publicCatalog, type ModulePricingCatalog } from './platform/modulePricing';
import { loadModulePricingOrNull } from './platform/modulePricingStore';

// What MatrixIQ costs, as visitors, the site's assistant and the sales
// quotation builder see it: individual modules, users and storage, set in
// Platform → Pricing (lib/platform/modulePricing.ts).

/** What visitors can pick and what it costs; null when prices can't be read. */
export async function publicModulePricing(): Promise<ModulePricingCatalog | null> {
  const catalog = await loadModulePricingOrNull();
  return catalog && publicCatalog(catalog);
}
