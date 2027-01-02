// Server only: which organization gets the built-in product list.
//
// The list is NANTA's own (AV, Robotics, AI Analytics, VisitIQ, with
// distributor and partner prices). It used to be compiled into the browser
// code, so every organization saw it. Now:
//   - NANTA always has it;
//   - another organization has it only when the platform flag below is on for
//     it (Platform → Feature flags). It then works on its own copy: its price
//     changes, renames and additions are its own product_catalog_overrides;
//   - everyone else starts empty.
// Never import this file, or lib/data/builtin, from a client component
// (tests/unit/builtinCatalog.test.ts checks).
import { hasProducts, type CatalogBase, type CatalogBaseResponse } from './catalogBase';
import { buildOverrideMap, type CatalogOverrideRow } from './catalogOverrides';
import type { FixedPrices } from './data/fixedPrices';
import { isFeatureEnabled } from './platform/featureFlags';
import { configOrgId } from './tenant/configOrg';
import { NANTA_ORG_ID } from './tenant/organizations';
import { standeeModels } from './data/builtin/standeeModels';
import { ledModels } from './data/builtin/ledModels';
import { aioModels } from './data/builtin/aioModels';
import { interactivePanelProducts } from './data/builtin/interactivePanelProducts';
import { avCameraProducts } from './data/builtin/avCameraProducts';
import { cableProducts } from './data/builtin/cableProducts';
import { roboticsProducts } from './data/builtin/roboticsProducts';
import { aiAnalytics } from './data/builtin/aiAnalytics';
import { aiBundles } from './data/builtin/aiBundles';
import { visitIqAddOns, visitIqPlans } from './data/builtin/visitiq';
import { aiPrices, ledPrices, servicePrices } from './data/builtin/fixedPrices';
import { listOverrides } from './productOverrideStore';

export const STARTER_CATALOG_FLAG = 'products.starter_catalogue';

type Records = Record<string, Record<string, unknown>>;
const records = (value: unknown) => value as Records;

export const BUILTIN_CATALOG: CatalogBase = {
  standee: records(standeeModels),
  led: records(ledModels),
  aio: records(aioModels),
  'interactive-panel': records(interactivePanelProducts),
  conference: records(avCameraProducts),
  'conference-accessory': records(
    Object.fromEntries(Object.entries(avCameraProducts).filter(([, p]) => p.accessory).map(([key, p]) => [key, p.accessory]))
  ),
  cables: records(cableProducts),
  robotics: records(roboticsProducts),
  'ai-analytics': records(Object.fromEntries(aiAnalytics.map((f) => [f.name, f]))),
  'ai-bundles': records(Object.fromEntries(aiBundles.map((b) => [b.name, b]))),
  'visitiq-plan': records(Object.fromEntries(visitIqPlans.map((p) => [p.id, p]))),
  'visitiq-addon': records(Object.fromEntries(visitIqAddOns.map((a) => [a.key, a])))
};

export async function hasStarterCatalog(orgId: string): Promise<boolean> {
  return orgId === NANTA_ORG_ID || isFeatureEnabled(STARTER_CATALOG_FLAG, orgId);
}

export async function catalogForOrg(orgId: string): Promise<CatalogBaseResponse> {
  return (await hasStarterCatalog(orgId)) ? { starter: true, records: BUILTIN_CATALOG } : { starter: false, records: {} };
}

/** The signed-in organization's list. */
export async function catalogForRequest(): Promise<CatalogBaseResponse> {
  return catalogForOrg(await configOrgId('product catalogue'));
}

/**
 * The calculators' other prices, per calculator. An organization gets a
 * calculator's prices when it has that calculator: from the built-in list, or
 * through products of that type it added itself (its LED quotation needs the
 * controller prices to come to the right total). MeetIQ and NTalk are sold
 * from the built-in list only.
 */
export function fixedPricesFor(starter: boolean, ownRows: CatalogOverrideRow[]): FixedPrices {
  const own = buildOverrideMap(ownRows);
  const has = (catalogId: string) => starter || hasProducts(catalogId, {}, own);
  return {
    led: has('led') ? ledPrices : null,
    ai: has('ai-analytics') || has('ai-bundles') ? aiPrices : null,
    services: starter ? servicePrices : null
  };
}

/** The signed-in organization's list with the calculators' other prices. */
export async function pricedCatalogForRequest(): Promise<CatalogBaseResponse> {
  const catalog = await catalogForRequest();
  return { ...catalog, prices: fixedPricesFor(catalog.starter, catalog.starter ? [] : await listOverrides()) };
}
