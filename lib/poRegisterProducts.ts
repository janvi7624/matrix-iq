// Item choices for the PO Register — the same product catalogs the quotation
// estimators sell from (lib/catalogRegistry.ts), with admin renames and
// admin-added products from the catalog editor merged in, grouped by
// department (AV / AI / Robotics). Client-safe: no db imports.
import { CATALOGS } from './catalogRegistry';
import type { CatalogBase } from './catalogBase';
import { CatalogOverrideRow, applyOverride, buildOverrideMap, extraProductKeys, overrideMapKey } from './catalogOverrides';

// 'Products' = the organization's own Product Master, for one that has no built-in catalog.
export const PO_DEPARTMENTS = ['AV', 'AI', 'Robotics', 'Products'] as const;
export type PoDepartment = (typeof PO_DEPARTMENTS)[number];

// Which department sells each catalog. VisitIQ is the robot visitor-
// management platform, so it sits with Robotics.
const CATALOG_DEPARTMENT: Record<string, PoDepartment> = {
  standee: 'AV',
  led: 'AV',
  aio: 'AV',
  'interactive-panel': 'AV',
  conference: 'AV',
  'conference-accessory': 'AV',
  cables: 'AV',
  'ai-analytics': 'AI',
  'ai-bundles': 'AI',
  robotics: 'Robotics',
  'visitiq-plan': 'Robotics',
  'visitiq-addon': 'Robotics'
};

export interface PoProductOption {
  department: PoDepartment;
  /** Catalog heading, e.g. "AV — LED" — the dropdown's group label. */
  group: string;
  /** Full product name / description — shown as a hint, not stored. */
  name: string;
  /** Model number (e.g. NT-EC-HD-30X) — what is picked, and stored as the PO's item. */
  model: string;
  /** Customer price per unit from the catalog, to pre-fill the PO rate. null when the catalog has no flat unit price (LED per sq ft, AI tiers). */
  price: number | null;
}

// Catalogs whose record keys are internal ids, not model numbers — their
// product name is used as the model instead.
const NAME_IS_MODEL = new Set(['ai-analytics', 'ai-bundles', 'visitiq-plan', 'visitiq-addon']);

function unitPrice(record: Record<string, unknown>): number | null {
  for (const f of ['customerPrice', 'endUserPrice', 'price', 'monthlyPrice']) {
    const n = Number(record[f]);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

function productName(record: Record<string, unknown>, nameField: string | null, key: string): string {
  const pick = (f: string | null) => (f && typeof record[f] === 'string' ? (record[f] as string).trim() : '');
  return pick(nameField) || pick('name') || pick('description') || pick('details') || key;
}

/** Product Master items as PO choices, grouped by their category. */
export function masterProductOptions(products: { name: string; category?: string; sellingPrice?: number }[]): PoProductOption[] {
  const seen = new Set<string>();
  return products.flatMap((p) => {
    const model = p.name.trim();
    if (!model || seen.has(model)) return [];
    seen.add(model);
    return [{ department: 'Products' as const, group: `Products — ${p.category?.trim() || 'General'}`, name: model, model, price: Number(p.sellingPrice) > 0 ? Number(p.sellingPrice) : null }];
  });
}

export function buildPoProductOptions(records: CatalogBase, overrideRows: CatalogOverrideRow[]): PoProductOption[] {
  const overrides = buildOverrideMap(overrideRows);
  const options: PoProductOption[] = [];
  for (const catalog of CATALOGS) {
    const department = CATALOG_DEPARTMENT[catalog.id];
    if (!department) continue;
    const base = records[catalog.id] ?? {};
    const keys = [...Object.keys(base), ...extraProductKeys(catalog.id, Object.keys(base), overrides)];
    const seen = new Set<string>();
    for (const key of keys) {
      const record = applyOverride(base[key] ?? {}, overrides.get(overrideMapKey(catalog.id, key)), catalog.nameField);
      const name = productName(record, catalog.nameField, key);
      const model = NAME_IS_MODEL.has(catalog.id) ? name : key;
      if (seen.has(model)) continue;
      seen.add(model);
      options.push({ department, group: catalog.label, name, model, price: unitPrice(record) });
    }
  }
  return options;
}
