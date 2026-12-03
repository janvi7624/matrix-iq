// Item choices for the PO Register — the same product catalogs the quotation
// estimators sell from (lib/catalogRegistry.ts), with admin renames and
// admin-added products from the catalog editor merged in, grouped by
// department (AV / AI / Robotics). Client-safe: no db imports.
import { CATALOGS } from './catalogRegistry';
import { CatalogOverrideRow, applyOverride, buildOverrideMap, extraProductKeys, overrideMapKey } from './catalogOverrides';

export const PO_DEPARTMENTS = ['AV', 'AI', 'Robotics'] as const;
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
  /** What is stored as the PO's Item / Description. */
  name: string;
}

function productName(record: Record<string, unknown>, nameField: string | null, key: string): string {
  const pick = (f: string | null) => (f && typeof record[f] === 'string' ? (record[f] as string).trim() : '');
  return pick(nameField) || pick('name') || pick('description') || pick('details') || key;
}

export function buildPoProductOptions(overrideRows: CatalogOverrideRow[]): PoProductOption[] {
  const overrides = buildOverrideMap(overrideRows);
  const options: PoProductOption[] = [];
  for (const catalog of CATALOGS) {
    const department = CATALOG_DEPARTMENT[catalog.id];
    if (!department) continue;
    const base = catalog.getBaseRecords();
    const keys = [...Object.keys(base), ...extraProductKeys(catalog.id, Object.keys(base), overrides)];
    const seen = new Set<string>();
    for (const key of keys) {
      const record = applyOverride(base[key] ?? {}, overrides.get(overrideMapKey(catalog.id, key)), catalog.nameField);
      const name = productName(record, catalog.nameField, key);
      if (seen.has(name)) continue;
      seen.add(name);
      options.push({ department, group: catalog.label, name });
    }
  }
  return options;
}
