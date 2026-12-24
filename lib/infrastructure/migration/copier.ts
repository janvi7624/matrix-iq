import type { Conn } from './conn';
import { batchSize, checksumColumns, copyColumns, ident, ORG_COLUMN, rowOrder, type Catalog, type ReferenceCopy, type TableChecksum, type TableInfo } from './plan';

// Moving one organization's rows between two databases, losslessly
// (docs/enterprise-saas-audit.md §14):
//   - rows travel as JSON built by PostgreSQL (row_to_json) and are rebuilt by
//     PostgreSQL (json_populate_recordset), so timestamps keep microseconds,
//     numerics keep precision and bytea keeps every byte;
//   - checksums: md5 over every row's JSON in primary-key order, computed the
//     same way on both sides under fixed session settings.

// Session settings that make row_to_json text identical on both databases.
export const CANONICAL_SESSION =
  "SET LOCAL TIME ZONE 'UTC'; SET LOCAL DateStyle = 'ISO, YMD'; SET LOCAL IntervalStyle = 'postgres'; SET LOCAL extra_float_digits = 1; SET LOCAL bytea_output = 'hex'";

const cols = (names: string[], alias?: string) => names.map((c) => (alias ? `${alias}.${ident(c)}` : ident(c))).join(', ');

export function checksumSql(table: TableInfo): string {
  return `SELECT COUNT(*)::bigint AS rows,
                 COALESCE(md5(string_agg(md5(row_to_json(x)::text), '' ORDER BY ${rowOrder(table, 'x')})), '') AS checksum
            FROM (SELECT ${cols(checksumColumns(table))} FROM ${ident(table.name)} WHERE ${ident(ORG_COLUMN)} = :orgId) x`;
}

export async function tableChecksum(conn: Conn, table: TableInfo, orgId: string): Promise<TableChecksum> {
  return conn.transaction(async (c) => {
    await c.exec(CANONICAL_SESSION);
    const [row] = await c.select<{ rows: string | number; checksum: string }>(checksumSql(table), { replacements: { orgId } });
    return { rows: Number(row?.rows ?? 0), checksum: row?.checksum ?? '' };
  });
}

export async function checksumTables(conn: Conn, tables: TableInfo[], orgId: string): Promise<Record<string, TableChecksum>> {
  const out: Record<string, TableChecksum> = {};
  for (const t of tables) out[t.name] = await tableChecksum(conn, t, orgId);
  return out;
}

/** Counts of this organization's rows, for tables that have any. */
export async function orgRowCounts(conn: Conn, tables: TableInfo[], orgId: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of tables) {
    const [row] = await conn.select<{ n: string | number }>(`SELECT COUNT(*)::bigint AS n FROM ${ident(t.name)} WHERE ${ident(ORG_COLUMN)} = :orgId`, { replacements: { orgId } });
    const n = Number(row?.n ?? 0);
    if (n) out[t.name] = n;
  }
  return out;
}

/** INSERT … SELECT FROM json_populate_recordset($1): PostgreSQL rebuilds the rows itself. */
export function insertSql(table: TableInfo, onConflictDoNothing = false): string {
  const c = cols(copyColumns(table));
  return `INSERT INTO ${ident(table.name)} (${c})${table.identityAlways ? ' OVERRIDING SYSTEM VALUE' : ''}
          SELECT ${c} FROM json_populate_recordset(NULL::${ident(table.name)}, $1::json)${onConflictDoNothing ? ' ON CONFLICT DO NOTHING' : ''}`;
}

export function batchSql(table: TableInfo): string {
  return `SELECT COALESCE(json_agg(row_to_json(x)), '[]'::json)::text AS data, COUNT(*)::int AS n
            FROM (SELECT ${cols(copyColumns(table), 's')} FROM ${ident(table.name)} s
                   WHERE s.${ident(ORG_COLUMN)} = :orgId ORDER BY ${rowOrder(table, 's')} LIMIT :limit OFFSET :offset) x`;
}

/** Foreign-key checks off for this transaction where the database allows it (needed for self-references and cycles). */
async function relaxForeignKeys(conn: Conn): Promise<boolean> {
  try {
    await conn.exec('SAVEPOINT mx_relax');
    await conn.exec('SET LOCAL session_replication_role = replica');
    await conn.exec('RELEASE SAVEPOINT mx_relax');
    return true;
  } catch {
    await conn.exec('ROLLBACK TO SAVEPOINT mx_relax').catch(() => undefined);
    return false;
  }
}

/**
 * The highest value each sequenced column holds in a database, across EVERY
 * organization. Used as a floor when resetting the target's sequences — see
 * resetSequences.
 */
export async function sequenceFloors(conn: Conn, table: TableInfo): Promise<Map<string, number>> {
  const floors = new Map<string, number>();
  for (const column of table.sequenced) {
    // Column names come from the catalog, never from input.
    const [row] = await conn.select<{ max: string | null }>(`SELECT MAX(${ident(column)})::text AS max FROM ${ident(table.name)}`);
    const max = Number(row?.max ?? 0);
    if (Number.isFinite(max) && max > 0) floors.set(column, max);
  }
  return floors;
}

/**
 * Advances every sequence of the table past the highest value now in it
 * (never backwards), and past `floors` when given.
 *
 * The floor matters. A copy carries only ONE organization's rows, so the
 * target's own MAX is that organization's highest id — not the highest id in
 * the database it came from. A dedicated database seeded that way hands out
 * ids that other organizations still hold back in the shared database, and
 * moving the organization home then fails on the primary key. Passing the
 * source's global maximum as the floor leaves a gap in the id range instead,
 * which costs nothing and keeps the round trip collision-free.
 */
export async function resetSequences(conn: Conn, table: TableInfo, floors?: Map<string, number>): Promise<void> {
  for (const column of table.sequenced) {
    const [row] = await conn.select<{ seq: string | null }>('SELECT pg_get_serial_sequence(:t, :c) AS seq', { replacements: { t: ident(table.name), c: column } });
    if (!row?.seq) continue;
    // seq comes from the catalog (already quoted), never from input.
    await conn.exec(
      `SELECT setval(:seq::regclass, GREATEST(COALESCE((SELECT MAX(${ident(column)}) FROM ${ident(table.name)}), 0), (SELECT last_value FROM ${row.seq}), :floor, 1), true)`,
      { replacements: { seq: row.seq, floor: floors?.get(column) ?? 1 } }
    );
  }
}

/** Copies one tenant table's rows for the organization, in one target transaction. Returns rows copied. */
export async function copyTable(source: Conn, target: Conn, table: TableInfo, orgId: string, relax: boolean): Promise<number> {
  const limit = batchSize(table);
  // Read from the source OUTSIDE the target transaction: the floor is the
  // source's highest id across all organizations, so ids minted in the
  // target can never clash with rows that stayed behind.
  const floors = await sequenceFloors(source, table);
  return target.transaction(async (t) => {
    if (relax) await relaxForeignKeys(t);
    let copied = 0;
    for (let offset = 0; ; offset += limit) {
      const [batch] = await source.select<{ data: string; n: number }>(batchSql(table), { replacements: { orgId, limit, offset } });
      const n = Number(batch?.n ?? 0);
      if (!n) break;
      await t.exec(insertSql(table), { bind: [batch.data] });
      copied += n;
      if (n < limit) break;
    }
    await resetSequences(t, table, floors);
    return copied;
  });
}

export function referenceSql(ref: ReferenceCopy, table: TableInfo): string {
  const conditions = ref.via
    .map((v) => `r.${ident(v.refColumn)} IN (SELECT f.${ident(v.fromColumn)} FROM ${ident(v.fromTable)} f WHERE f.${ident(ORG_COLUMN)} = :orgId AND f.${ident(v.fromColumn)} IS NOT NULL)`)
    .join(' OR ');
  // Columns pointing into tenant tables are cleared in the copy (see ReferenceCopy.nullColumns).
  const select = copyColumns(table)
    .map((c) => (ref.nullColumns.includes(c) ? `NULL AS ${ident(c)}` : `r.${ident(c)}`))
    .join(', ');
  return `SELECT COALESCE(json_agg(row_to_json(x)), '[]'::json)::text AS data, COUNT(*)::int AS n
            FROM (SELECT ${select} FROM ${ident(table.name)} r WHERE ${conditions}) x`;
}

/** Copies the rows of a non-tenant table that this organization's rows point at; existing rows in the target are kept. */
export async function copyReferences(source: Conn, target: Conn, ref: ReferenceCopy, table: TableInfo, orgId: string): Promise<number> {
  const [batch] = await source.select<{ data: string; n: number }>(referenceSql(ref, table), { replacements: { orgId } });
  const n = Number(batch?.n ?? 0);
  if (!n) return 0;
  await target.transaction(async (t) => {
    await t.exec(insertSql(table, true), { bind: [batch.data] });
    await resetSequences(t, table);
  });
  return n;
}

/* ------------------------- copying back (merge) ------------------------- */
// Moving back to NANTA: NANTA's database still holds the organization's rows
// from before the move (kept read-only). They are brought up to date in place
// — new rows added, changed rows updated — instead of removed and copied
// again, so no ON DELETE action can fire on NANTA's shared tables and no
// special database permission is needed.

/** INSERT … ON CONFLICT (primary key) DO UPDATE: rows already there are updated, never removed. Pure. */
export function upsertSql(table: TableInfo): string {
  const c = copyColumns(table);
  const keep = new Set([...table.primaryKey, ...(table.identityAlways ? table.sequenced : [])]);
  const set = c.filter((x) => !keep.has(x)).map((x) => `${ident(x)} = EXCLUDED.${ident(x)}`);
  return `${insertSql(table)}
          ON CONFLICT (${table.primaryKey.map(ident).join(', ')}) ${set.length ? `DO UPDATE SET ${set.join(', ')}` : 'DO NOTHING'}`;
}

/** Copies one table's rows into a database that may already hold an older copy of them. Returns rows copied.
 *  A table without a primary key can't be matched row by row: its rows are replaced (nothing can point at it). */
export async function upsertTable(source: Conn, target: Conn, table: TableInfo, orgId: string, relax: boolean): Promise<number> {
  if (!table.primaryKey.length) {
    return target.transaction(async (t) => {
      await t.exec(`DELETE FROM ${ident(table.name)} WHERE ${ident(ORG_COLUMN)} = :orgId`, { replacements: { orgId } });
      return copyTable(source, t, table, orgId, relax);
    });
  }
  const limit = batchSize(table);
  // Same floor as copyTable, for the same reason: coming home, the target
  // keeps other organizations' rows, so its sequence must clear both sides.
  const floors = await sequenceFloors(source, table);
  return target.transaction(async (t) => {
    if (relax) await relaxForeignKeys(t);
    let copied = 0;
    for (let offset = 0; ; offset += limit) {
      const [batch] = await source.select<{ data: string; n: number }>(batchSql(table), { replacements: { orgId, limit, offset } });
      const n = Number(batch?.n ?? 0);
      if (!n) break;
      await t.exec(upsertSql(table), { bind: [batch.data] });
      copied += n;
      if (n < limit) break;
    }
    await resetSequences(t, table, floors);
    return copied;
  });
}

/** A foreign key from a non-organization table (festivals.created_by …) into an organization table. */
export interface InboundKey {
  table: string;
  columns: string[];
  refColumns: string[];
}

/** Inbound keys per organization table. Pure. */
export function inboundKeys(catalog: Catalog, tenantTables: string[]): Map<string, InboundKey[]> {
  const tenant = new Set(tenantTables);
  const out = new Map<string, InboundKey[]>();
  for (const fk of catalog.foreignKeys) {
    if (tenant.has(fk.table) || !tenant.has(fk.refTable)) continue;
    (out.get(fk.refTable) ?? out.set(fk.refTable, []).get(fk.refTable)!).push({ table: fk.table, columns: fk.columns, refColumns: fk.refColumns });
  }
  return out;
}

const pkMatch = (table: TableInfo, a: string, b: string) => table.primaryKey.map((c) => `${a}.${ident(c)} = ${b}.${ident(c)}`).join(' AND ');

export class StaleRowsReferencedError extends Error {
  constructor(details: string) {
    super(
      `Some rows were deleted in the organization's database, but NANTA's database still has other records pointing at them (${details}). ` +
        `Removing them would change those records. Ask a database admin to run GRANT SET ON PARAMETER session_replication_role TO <app user>, or clear those references, then try again.`
    );
    this.name = 'StaleRowsReferencedError';
  }
}

/**
 * Removes from `target` the organization's rows that `source` no longer has
 * (deleted there after the move), children first, in one transaction. Where
 * the database won't suspend foreign-key actions, a row that a NANTA-wide
 * table still points at is not removed: the whole step is refused instead,
 * so no ON DELETE action reaches shared data. Returns rows removed.
 */
export async function removeStaleRows(source: Conn, target: Conn, tablesParentsFirst: TableInfo[], orgId: string, inbound: Map<string, InboundKey[]>): Promise<number> {
  const keyed = tablesParentsFirst.filter((t) => t.primaryKey.length);
  // Primary keys the organization's database still has, per table.
  const keep = new Map<string, string>();
  for (const table of keyed) {
    const obj = table.primaryKey.map((c) => `'${c.replace(/'/g, "''")}', s.${ident(c)}`).join(', ');
    const [row] = await source.select<{ data: string }>(
      `SELECT COALESCE(json_agg(json_build_object(${obj})), '[]'::json)::text AS data FROM ${ident(table.name)} s WHERE s.${ident(ORG_COLUMN)} = :orgId`,
      { replacements: { orgId } }
    );
    keep.set(table.name, row?.data ?? '[]');
  }
  return target.transaction(async (t) => {
    const relaxed = await relaxForeignKeys(t);
    let removed = 0;
    for (const table of [...keyed].reverse()) {
      const stale = `x.${ident(ORG_COLUMN)} = $2 AND NOT EXISTS (SELECT 1 FROM json_populate_recordset(NULL::${ident(table.name)}, $1::json) k WHERE ${pkMatch(table, 'k', 'x')})`;
      const bind = [keep.get(table.name)!, orgId];
      const [count] = await t.select<{ n: number }>(`SELECT COUNT(*)::int AS n FROM ${ident(table.name)} x WHERE ${stale}`, { bind });
      if (!Number(count?.n)) continue;
      if (!relaxed) {
        const held: string[] = [];
        for (const fk of inbound.get(table.name) ?? []) {
          const on = fk.columns.map((c, i) => `f.${ident(c)} = x.${ident(fk.refColumns[i])}`).join(' AND ');
          const [refs] = await t.select<{ n: number }>(`SELECT COUNT(*)::int AS n FROM ${ident(fk.table)} f JOIN ${ident(table.name)} x ON ${on} WHERE ${stale}`, { bind });
          if (Number(refs?.n)) held.push(`${fk.table}.${fk.columns.join('+')} → ${table.name}: ${refs.n}`);
        }
        if (held.length) throw new StaleRowsReferencedError(held.join('; '));
      }
      const rows = await t.select<{ n: number }>(`WITH d AS (DELETE FROM ${ident(table.name)} x WHERE ${stale} RETURNING 1) SELECT COUNT(*)::int AS n FROM d`, { bind });
      removed += Number(rows[0]?.n ?? 0);
    }
    return removed;
  });
}

export class ForeignKeyActionsError extends Error {
  constructor(where: string) {
    super(`Foreign-key actions can't be suspended on the ${where} database (needs a role allowed to SET session_replication_role), and other tables point at this organization's rows; removing them would change those tables.`);
    this.name = 'ForeignKeyActionsError';
  }
}

/** Deletes the organization's rows from these tables, children first, in one transaction. Reference rows are left alone.
 *  requireRelaxed: refuse (and change nothing) unless foreign-key actions are suspended — set when non-tenant tables point in. */
export async function deleteOrgRows(conn: Conn, tablesParentsFirst: TableInfo[], orgId: string, requireRelaxed = false): Promise<number> {
  return conn.transaction(async (t) => {
    if (!(await relaxForeignKeys(t)) && requireRelaxed) throw new ForeignKeyActionsError(conn.label);
    let deleted = 0;
    for (const table of [...tablesParentsFirst].reverse()) {
      const rows = await t.select<{ n: number }>(
        `WITH d AS (DELETE FROM ${ident(table.name)} WHERE ${ident(ORG_COLUMN)} = :orgId RETURNING 1) SELECT COUNT(*)::int AS n FROM d`,
        { replacements: { orgId } }
      );
      deleted += Number(rows[0]?.n ?? 0);
    }
    return deleted;
  });
}
