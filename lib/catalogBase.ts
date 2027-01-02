// The built-in product list as ONE organization sees it. Client-safe: types
// and pure helpers only. The records themselves (with NANTA's dealer prices)
// live in lib/data/builtin and are handed out per organization by
// lib/builtinCatalog.ts through /api/product-catalog.
import type { FixedPrices } from './data/fixedPrices';
import { activeKeys, extraProductKeys, type OverrideMap } from './catalogOverrides';

/** catalog id (lib/catalogRegistry.ts) -> product key -> record */
export type CatalogBase = Record<string, Record<string, Record<string, unknown>>>;

export interface CatalogBaseResponse {
  /** true when this organization works from the built-in list; false = it starts empty. */
  starter: boolean;
  records: CatalogBase;
  /** Only from /api/product-catalog: the calculators' other prices. */
  prices?: FixedPrices;
}

export const EMPTY_CATALOG: CatalogBaseResponse = { starter: false, records: {} };

/** Product Master category as an organization without the built-in list sees it. */
export function ownCategoryOf(product: { category?: string | null }): string {
  return product.category?.trim() || 'No category';
}

/** Its categories, A to Z, "No category" last. */
export function ownCategories(products: { category?: string | null }[]): string[] {
  const last = ownCategoryOf({});
  return [...new Set(products.map(ownCategoryOf))].sort((a, b) => Number(a === last) - Number(b === last) || a.localeCompare(b));
}

/** The keys of one catalog that can be sold: built-in + the organization's own, minus discontinued. */
export function sellableKeys(catalogId: string, base: CatalogBase, overrides: OverrideMap): string[] {
  const keys = Object.keys(base[catalogId] || {});
  return activeKeys(catalogId, [...keys, ...extraProductKeys(catalogId, keys, overrides)], overrides);
}

export function hasProducts(catalogId: string, base: CatalogBase, overrides: OverrideMap): boolean {
  return sellableKeys(catalogId, base, overrides).length > 0;
}

export interface QuotableProducts {
  standee: boolean;
  led: boolean;
  interactivePanel: boolean;
  conference: boolean;
  cables: boolean;
  /** "Suggest by room size" names built-in models, so it needs the built-in list. */
  avSolution: boolean;
  av: boolean;
  robotics: boolean;
  ntra: boolean;
  visitiq: boolean;
  /** MatrixIQ, MeetIQ and NTalk are fixed-price products of the built-in list. */
  aiServices: boolean;
  ai: boolean;
}

/** Which quotation calculators have something to sell for this organization. */
export function quotableProducts(catalog: CatalogBaseResponse, overrides: OverrideMap): QuotableProducts {
  const has = (id: string) => hasProducts(id, catalog.records, overrides);
  const standee = has('standee');
  const led = has('led') || has('aio');
  const interactivePanel = has('interactive-panel');
  const conference = has('conference');
  const cables = has('cables');
  const ntra = has('ai-analytics') || has('ai-bundles');
  const visitiq = has('visitiq-plan');
  const aiServices = catalog.starter;
  return {
    standee, led, interactivePanel, conference, cables,
    avSolution: catalog.starter,
    av: standee || led || interactivePanel || conference || cables,
    robotics: has('robotics'),
    ntra, visitiq, aiServices,
    ai: ntra || visitiq || aiServices
  };
}
