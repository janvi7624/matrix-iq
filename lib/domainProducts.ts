// Per-domain product names for the Demo Schedule "products demonstrated"
// picker and the Site Visit form — lets a demo cover more than one domain
// (e.g. AV + AI) and lists the actual products/models within each, not just
// the domain name. Built on the server from the organization's own list
// (/api/product-catalog/demo-products): names only, never prices.
// Pure, safe to import client-side.
import { DomainKey } from './types';
import { DOMAIN_DISPLAY_NAME } from './domainLabels';
import type { CatalogBaseResponse } from './catalogBase';
import { buildOverrideMap, extraProductKeys, overrideMapKey, type CatalogOverrideRow } from './catalogOverrides';

// ---------------------------------------------------------------------------
// Demo Schedule picker: product → model, two levels.
// e.g. AV → Conferencing Cameras & Microphones → NT-EC-VB-4K (Video Bar).
// `models` is the dropdown; an "Other" option lets the rep type any model not
// in the catalog. `flat` is the one-level list the Site Visit form uses.
// ---------------------------------------------------------------------------

export interface DemoProductGroup {
  product: string;
  models: string[];
}

export interface DemoCatalog {
  /** Domains this organization can demo, in display order. */
  domains: DomainKey[];
  groups: Partial<Record<DomainKey, DemoProductGroup[]>>;
  flat: Partial<Record<DomainKey, string[]>>;
  /** Product Master names, suggested where a product is typed. */
  ownProducts: string[];
}

export const EMPTY_DEMO_CATALOG: DemoCatalog = { domains: [], groups: {}, flat: {}, ownProducts: [] };

/** Line separator between the product and its model in a stored demo line. */
export const DEMO_MODEL_SEPARATOR = ' — ';

const ALL_DOMAINS = Object.keys(DOMAIN_DISPLAY_NAME) as DomainKey[];

function groupBy(entries: [string, string][]): DemoProductGroup[] {
  const map = new Map<string, string[]>();
  for (const [model, group] of entries) {
    const k = group || 'Other';
    map.set(k, [...(map.get(k) ?? []), model]);
  }
  return [...map].map(([product, models]) => ({ product, models }));
}

/**
 * Built-in products keep their built-in names here (a demo line stores the
 * name, so a rename must not orphan saved lines); products the organization
 * added itself are listed after them.
 */
export function buildDemoCatalog(catalog: CatalogBaseResponse, overrideRows: CatalogOverrideRow[], ownProducts: string[]): DemoCatalog {
  const overrides = buildOverrideMap(overrideRows);
  const entries = (id: string): [string, Record<string, unknown>][] => {
    const base = catalog.records[id] ?? {};
    const added = extraProductKeys(id, Object.keys(base), overrides).map((key): [string, Record<string, unknown>] => {
      const row = overrides.get(overrideMapKey(id, key))!;
      return [key, { ...(row.fields ?? {}), ...(row.name ? { name: row.name } : {}) }];
    });
    return [...Object.entries(base), ...added];
  };
  const keys = (id: string) => entries(id).map(([key]) => key);
  const names = (id: string) => entries(id).map(([key, r]) => String(r.name || key));

  const all: Partial<Record<DomainKey, DemoProductGroup[]>> = {
    av: [
      { product: 'Standee', models: keys('standee') },
      { product: 'LED Display', models: keys('led') },
      { product: 'Interactive Flat Panel', models: [...names('interactive-panel'), ...keys('aio')] },
      { product: 'Conferencing Cameras & Microphones', models: entries('conference').map(([key, r]) => (r.category ? `${key} (${r.category})` : key)) },
      { product: 'AV Cables', models: keys('cables') },
      { product: 'AV Solution (room-based)', models: [] }
    ],
    robotics: groupBy(entries('robotics').map(([key, r]) => [key, String(r.category ?? '')])),
    ai: [
      { product: 'AI Bundle', models: names('ai-bundles') },
      { product: 'AI Analytics (individual)', models: names('ai-analytics') }
    ],
    visitiq: [{ product: 'VisitIQ Plan', models: names('visitiq-plan') }]
  };

  const groups: DemoCatalog['groups'] = {};
  for (const domain of ALL_DOMAINS) {
    const list = (all[domain] ?? []).filter((g) => catalog.starter || g.models.length);
    if (list.length) groups[domain] = list;
  }
  return {
    // System Integration has no product list; it is always typed.
    domains: ALL_DOMAINS.filter((d) => catalog.starter || d === 'si' || groups[d]),
    groups,
    flat: { av: (groups.av ?? []).map((g) => g.product), ai: groups.ai ? names('ai-bundles') : [], robotics: keys('robotics'), visitiq: names('visitiq-plan') },
    ownProducts: [...new Set(ownProducts.map((n) => n.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b))
  };
}

/**
 * Tidy a demo product line typed through DemoProductPicker before it is saved:
 * drops a dangling "—" (Other model picked, nothing typed), lifts a model into
 * the product slot when only the model was typed, and returns '' for a line
 * with nothing typed at all so the caller can drop it.
 */
export function cleanDemoProductName(raw: string): string {
  let s = raw.replace(/\s+/g, ' ').trim().replace(/\s*—\s*$/, '');
  s = s.replace(/^Other \(\s*\):\s*/, 'Other: ');
  const m = /^([^:]+):\s*(.*)$/.exec(s);
  if (!m) return s;
  let rest = m[2].replace(/^—\s*/, '').trim();
  if (!rest) return '';
  rest = rest.replace(/\s*—\s*$/, '');
  return `${m[1]}: ${rest}`;
}
