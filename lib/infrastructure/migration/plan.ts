// Which tables an organization's data lives in, and in what order to copy
// them (docs/enterprise-saas-audit.md §14). Pure — built from a catalog read
// from the source database (catalog.ts), unit tested.
//
//   tenant tables      have organization_id and are not control plane: every
//                      row WHERE organization_id = <org> is copied, parents
//                      before children (foreign-key order).
//   reference tables   non-tenant tables a tenant table points at
//                      (organizations, festivals, …): only the rows that are
//                      actually referenced are copied, first, and never
//                      overwritten in the target.
//   control plane      stays in the shared database only (platform_*,
//                      infrastructure_*, customization_*, routing tables…).
//   unclassified       no organization_id, not global, not control plane: a
//                      table whose rows can't be attributed to an
//                      organization. Any rows there BLOCK the migration.

export interface TableInfo {
  name: string;
  columns: string[];
  /** Columns that can't be inserted (GENERATED ALWAYS AS …). */
  generated: string[];
  /** Columns filled from a sequence (serial / identity) — reset after the copy. */
  sequenced: string[];
  /** GENERATED ALWAYS AS IDENTITY: inserts need OVERRIDING SYSTEM VALUE. */
  identityAlways: boolean;
  primaryKey: string[];
}

export interface ForeignKey {
  table: string;
  columns: string[];
  refTable: string;
  refColumns: string[];
}

export interface Catalog {
  tables: TableInfo[];
  foreignKeys: ForeignKey[];
}

export interface ReferenceCopy {
  table: string;
  /** Rows of `table` whose `refColumn` appears in `fromTable.fromColumn` for the organization. */
  via: { fromTable: string; fromColumn: string; refColumn: string }[];
  /** Its columns that point INTO tenant tables (festivals.created_by → users): copied as NULL, the
   *  referenced row may belong to another organization and isn't in the target. */
  nullColumns: string[];
}

export interface CopyPlan {
  tenantTables: string[];
  references: ReferenceCopy[];
  controlPlane: string[];
  unclassified: string[];
  /** Tenant tables in a foreign-key cycle (or self-referencing) — copied with FK checks deferred where the database allows. */
  cyclic: string[];
  /** Foreign keys from non-tenant tables into tenant tables (`table.column → tenant`). Removing this
   *  organization's rows would fire their ON DELETE actions on shared data, so rollback must
   *  remove rows with foreign-key actions suspended. */
  inbound: string[];
  problems: string[];
}

export const ORG_COLUMN = 'organization_id';

const CONTROL_PLANE_EXACT = new Set([
  'SequelizeMeta',
  'organization_database_configs',
  'organization_storage_configs',
  'organization_module_entitlements',
  'organization_usage_daily',
  'organization_infrastructure_billing',
  'organization_write_locks'
]);
const CONTROL_PLANE_PREFIXES = ['platform_', 'infrastructure_', 'customization_', 'database_migration'];
const GLOBAL_TABLES = new Set(['organizations', 'festivals']);

export function isControlPlaneTable(name: string): boolean {
  return CONTROL_PLANE_EXACT.has(name) || CONTROL_PLANE_PREFIXES.some((p) => name.startsWith(p));
}

export function buildCopyPlan(catalog: Catalog): CopyPlan {
  const byName = new Map(catalog.tables.map((t) => [t.name, t]));
  const tenant = new Set<string>();
  const controlPlane: string[] = [];
  const unclassified: string[] = [];
  for (const t of catalog.tables) {
    if (isControlPlaneTable(t.name)) controlPlane.push(t.name);
    else if (t.columns.includes(ORG_COLUMN) && !GLOBAL_TABLES.has(t.name)) tenant.add(t.name);
    else if (!GLOBAL_TABLES.has(t.name)) unclassified.push(t.name);
  }

  const problems: string[] = [];
  // Reference rows: FKs from tenant tables to non-tenant tables.
  const refs = new Map<string, ReferenceCopy>();
  const edges = new Map<string, Set<string>>(); // child -> parents (tenant only)
  const selfRef = new Set<string>();
  for (const fk of catalog.foreignKeys) {
    if (!tenant.has(fk.table)) continue;
    if (tenant.has(fk.refTable)) {
      if (fk.refTable === fk.table) selfRef.add(fk.table);
      else (edges.get(fk.table) ?? edges.set(fk.table, new Set()).get(fk.table)!).add(fk.refTable);
      continue;
    }
    if (fk.refTable === 'SequelizeMeta') continue;
    if (fk.columns.length !== 1) {
      problems.push(`${fk.table} → ${fk.refTable}: multi-column foreign keys to non-organization tables are not supported.`);
      continue;
    }
    if (!byName.has(fk.refTable)) continue;
    const r = refs.get(fk.refTable) ?? { table: fk.refTable, via: [], nullColumns: [] };
    r.via.push({ fromTable: fk.table, fromColumn: fk.columns[0], refColumn: fk.refColumns[0] });
    refs.set(fk.refTable, r);
  }

  const inbound: string[] = [];
  for (const fk of catalog.foreignKeys) {
    if (tenant.has(fk.table) || !tenant.has(fk.refTable)) continue;
    inbound.push(`${fk.table}.${fk.columns.join('+')} → ${fk.refTable}`);
    const r = refs.get(fk.table);
    if (r) for (const c of fk.columns) if (!r.nullColumns.includes(c)) r.nullColumns.push(c);
  }
  for (const r of refs.values()) r.nullColumns.sort();

  // Kahn's algorithm, ties broken by name so the order is stable.
  const order: string[] = [];
  const remaining = new Set(tenant);
  for (;;) {
    const ready = [...remaining].filter((t) => [...(edges.get(t) ?? [])].every((p) => !remaining.has(p))).sort();
    if (!ready.length) break;
    for (const t of ready) {
      order.push(t);
      remaining.delete(t);
    }
  }
  const cyclic = [...new Set([...remaining, ...selfRef])].sort();
  order.push(...[...remaining].sort());

  for (const name of tenant) {
    if (!byName.get(name)!.columns.length) problems.push(`${name} has no columns.`);
  }

  return {
    tenantTables: order,
    references: [...refs.values()].sort((a, b) => a.table.localeCompare(b.table)),
    controlPlane: controlPlane.sort(),
    unclassified: unclassified.sort(),
    cyclic,
    inbound: inbound.sort(),
    problems
  };
}

/** Double-quoted identifier. Pure. */
export function ident(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/**
 * For a table without organization_id (unclassified): SQL counting the rows
 * that could belong to the organization being moved (replacement :orgId).
 *
 * When the table points at an organization's table (user_id → users …), a
 * row is attributed through that parent: it counts if any parent belongs to
 * this organization, or if every such link is NULL (can't tell — counted, to
 * fail safe). Rows of other organizations don't count: they are not this
 * organization's to move. Without such a link, every row counts. Pure.
 */
export function unclassifiedRowsSql(table: string, catalog: Catalog, tenantTables: string[]): string {
  const tenant = new Set(tenantTables);
  const links = catalog.foreignKeys.filter((fk) => fk.table === table && fk.columns.length === 1 && tenant.has(fk.refTable) && fk.refTable !== table);
  if (!links.length) return `SELECT COUNT(*)::bigint AS n FROM ${ident(table)}`;
  const ours = links
    .map((fk, i) => `EXISTS (SELECT 1 FROM ${ident(fk.refTable)} p${i} WHERE p${i}.${ident(fk.refColumns[0])} = t.${ident(fk.columns[0])} AND p${i}.${ident(ORG_COLUMN)} = :orgId)`)
    .join(' OR ');
  const unknown = links.map((fk) => `t.${ident(fk.columns[0])} IS NULL`).join(' AND ');
  return `SELECT COUNT(*)::bigint AS n FROM ${ident(table)} t WHERE (${ours}) OR (${unknown})`;
}

/** Columns that are written by the copy (everything but generated ones), sorted for stable checksums. Pure. */
export function copyColumns(table: TableInfo): string[] {
  return table.columns.filter((c) => !table.generated.includes(c)).slice().sort();
}

/** Every column, sorted — what the checksum covers. Pure. */
export function checksumColumns(table: TableInfo): string[] {
  return table.columns.slice().sort();
}

/** ORDER BY for deterministic batches and checksums (primary key, else the whole row). Pure. */
export function rowOrder(table: TableInfo, alias = 'x'): string {
  return table.primaryKey.length ? table.primaryKey.map((c) => `${alias}.${ident(c)}`).join(', ') : `md5(row_to_json(${alias})::text)`;
}

/** Rows per batch: few for wide binary tables. Pure. */
export function batchSize(table: TableInfo): number {
  return table.name === 'file_objects' ? 10 : 500;
}

export interface TableChecksum {
  rows: number;
  checksum: string;
}

/** Tables whose counts or checksums differ (or are missing on one side). Pure. */
export function checksumMismatches(source: Record<string, TableChecksum>, target: Record<string, TableChecksum>): string[] {
  const names = new Set([...Object.keys(source), ...Object.keys(target)]);
  return [...names]
    .filter((n) => !source[n] || !target[n] || source[n].rows !== target[n].rows || source[n].checksum !== target[n].checksum)
    .sort();
}

/** Tables whose schemas differ between the two databases (the copy needs identical columns). Pure. */
export interface SchemaAlignment {
  /** Source tables narrowed to what the target has: only shared columns. Copied and verified. */
  tables: TableInfo[];
  /** Tables only in the source (not created by this build's migrations). */
  missingTables: string[];
  /** Columns only in the source, per table. */
  sourceOnlyColumns: Record<string, string[]>;
  /** Columns only in the target, per table: they get their defaults. */
  targetOnlyColumns: Record<string, string[]>;
}

/**
 * Lines the source's tables up with the target's (docs/enterprise-saas-audit.md
 * §33). The target is built from this build's migrations; the shared database
 * can carry leftovers from migrations that no longer exist (a table, extra
 * columns) that the app does not use. Those are left where they are — the
 * shared rows are never deleted — and only what both sides have is copied and
 * verified. Whether the organization has DATA in a leftover is checked
 * separately (leftoverDataSql): if it does, the move is refused. Pure.
 */
export function alignSchemas(names: string[], source: Catalog, target: Catalog): SchemaAlignment {
  const t = new Map(target.tables.map((x) => [x.name, x]));
  const s = new Map(source.tables.map((x) => [x.name, x]));
  const tables: TableInfo[] = [];
  const missingTables: string[] = [];
  const sourceOnlyColumns: Record<string, string[]> = {};
  const targetOnlyColumns: Record<string, string[]> = {};
  for (const name of names) {
    const a = s.get(name);
    const b = t.get(name);
    if (!a) continue;
    if (!b) {
      missingTables.push(name);
      continue;
    }
    const both = new Set(b.columns);
    const extra = a.columns.filter((c) => !both.has(c));
    const theirs = b.columns.filter((c) => !a.columns.includes(c));
    if (extra.length) sourceOnlyColumns[name] = extra;
    if (theirs.length) targetOnlyColumns[name] = theirs;
    const keep = (cols: string[]) => cols.filter((c) => both.has(c));
    tables.push({
      ...a,
      columns: keep(a.columns),
      // Generated on either side: never written by the copy.
      generated: [...new Set([...keep(a.generated), ...b.generated.filter((c) => a.columns.includes(c))])],
      sequenced: keep(a.sequenced),
      primaryKey: a.primaryKey.every((c) => both.has(c)) ? a.primaryKey : [],
      identityAlways: b.identityAlways
    });
  }
  return { tables, missingTables, sourceOnlyColumns, targetOnlyColumns };
}

/**
 * SQL counting the organization's data in a leftover (replacement :orgId):
 * its rows in a table the target lacks, or its rows where a column the target
 * lacks holds something other than its default (a column added with DEFAULT
 * false holds false in every row — that is not data). A default that calls a
 * function (now(), nextval()) can't be compared, so any value counts. Null
 * when there is nothing to check (no organization_id). Pure.
 */
export function leftoverDataSql(table: TableInfo, sourceOnlyColumns: { name: string; default: string | null }[] | null): string | null {
  if (!table.columns.includes(ORG_COLUMN)) return null;
  const where = `${ident(ORG_COLUMN)} = :orgId`;
  if (!sourceOnlyColumns) return `SELECT COUNT(*)::bigint AS n FROM ${ident(table.name)} WHERE ${where}`;
  if (!sourceOnlyColumns.length) return null;
  const constant = (d: string | null): d is string => !!d && !/[A-Za-z_]\w*\s*\(/.test(d) && !/;/.test(d);
  const holds = sourceOnlyColumns.map((c) => (constant(c.default) ? `(${ident(c.name)} IS NOT NULL AND ${ident(c.name)} IS DISTINCT FROM ${c.default})` : `${ident(c.name)} IS NOT NULL`));
  return `SELECT COUNT(*)::bigint AS n FROM ${ident(table.name)} WHERE ${where} AND (${holds.join(' OR ')})`;
}

export function schemaMismatches(tables: string[], source: Catalog, target: Catalog): string[] {
  const t = new Map(target.tables.map((x) => [x.name, x]));
  const s = new Map(source.tables.map((x) => [x.name, x]));
  const out: string[] = [];
  for (const name of tables) {
    const a = s.get(name);
    const b = t.get(name);
    if (!b) out.push(`${name}: missing in the target database`);
    else if (a && checksumColumns(a).join(',') !== checksumColumns(b).join(',')) out.push(`${name}: columns differ`);
  }
  return out;
}
