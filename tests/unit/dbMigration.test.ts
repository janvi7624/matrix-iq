import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runAsOrg, runUnscoped } from '../../lib/tenant/context';
import {
  buildCopyPlan,
  checksumMismatches,
  copyColumns,
  isControlPlaneTable,
  rowOrder,
  schemaMismatches,
  alignSchemas,
  leftoverDataSql,
  unclassifiedRowsSql,
  type Catalog,
  type TableInfo
} from '../../lib/infrastructure/migration/plan';
import {
  batchSql,
  checksumSql,
  copyTable,
  deleteOrgRows,
  ForeignKeyActionsError,
  insertSql,
  referenceSql
} from '../../lib/infrastructure/migration/copier';
import type { Conn, QueryOptions } from '../../lib/infrastructure/migration/conn';
import {
  __resetWriteLocksForTests,
  installWriteGuard,
  isWriteStatement,
  noteWriteLock,
  OrgWriteLockedError,
  orgWriteLock,
  writeRefused
} from '../../lib/infrastructure/writeLocks';

// The organization a request carries in its signed header (proxy.ts), when there is no runAsOrg.
const requestOrg = vi.hoisted(() => ({ id: null as string | null }));
vi.mock('../../lib/infrastructure/requestOrgHeader', () => ({ trustedRequestOrgId: () => requestOrg.id }));

// Phase 6 — moving an organization between databases (docs/enterprise-saas-audit.md §14):
// the copy plan, the SQL the copier sends, and the write locks. No database.

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function table(name: string, columns: string[], extra: Partial<TableInfo> = {}): TableInfo {
  return { name, columns, generated: [], sequenced: [], identityAlways: false, primaryKey: ['id'], ...extra };
}

const catalog: Catalog = {
  tables: [
    table('organizations', ['id', 'name']),
    table('festivals', ['id', 'name', 'created_by']),
    table('users', ['id', 'organization_id', 'email', 'manager_id']),
    table('leaves', ['id', 'organization_id', 'user_id']),
    table('festival_campaigns', ['id', 'organization_id', 'festival_id', 'created_by']),
    table('a_cycle', ['id', 'organization_id', 'b_id']),
    table('b_cycle', ['id', 'organization_id', 'a_id']),
    table('platform_invoices', ['id', 'organization_id']),
    table('organization_write_locks', ['organization_id', 'kind'], { primaryKey: ['organization_id'] }),
    table('database_migration_logs', ['id', 'migration_id']),
    table('SequelizeMeta', ['name'], { primaryKey: ['name'] }),
    table('loose_settings', ['id', 'value'])
  ],
  foreignKeys: [
    { table: 'users', columns: ['organization_id'], refTable: 'organizations', refColumns: ['id'] },
    { table: 'users', columns: ['manager_id'], refTable: 'users', refColumns: ['id'] },
    { table: 'leaves', columns: ['user_id'], refTable: 'users', refColumns: ['id'] },
    { table: 'festival_campaigns', columns: ['festival_id'], refTable: 'festivals', refColumns: ['id'] },
    { table: 'festival_campaigns', columns: ['created_by'], refTable: 'users', refColumns: ['id'] },
    { table: 'festivals', columns: ['created_by'], refTable: 'users', refColumns: ['id'] },
    { table: 'a_cycle', columns: ['b_id'], refTable: 'b_cycle', refColumns: ['id'] },
    { table: 'b_cycle', columns: ['a_id'], refTable: 'a_cycle', refColumns: ['id'] }
  ]
};

describe('copy plan', () => {
  const plan = buildCopyPlan(catalog);

  it('keeps control-plane tables in the shared database', () => {
    expect(plan.controlPlane).toEqual(['SequelizeMeta', 'database_migration_logs', 'organization_write_locks', 'platform_invoices']);
    for (const t of plan.controlPlane) expect(plan.tenantTables).not.toContain(t);
    expect(isControlPlaneTable('customization_requests')).toBe(true);
    expect(isControlPlaneTable('infrastructure_health_checks')).toBe(true);
    // Billing settings stay with the Platform when an organization moves to its own database.
    expect(isControlPlaneTable('organization_infrastructure_billing')).toBe(true);
    expect(isControlPlaneTable('users')).toBe(false);
  });

  it('copies tenant tables parents first, cycles last', () => {
    const order = plan.tenantTables;
    expect(new Set(order)).toEqual(new Set(['users', 'leaves', 'festival_campaigns', 'a_cycle', 'b_cycle']));
    expect(order.indexOf('users')).toBeLessThan(order.indexOf('leaves'));
    expect(order.indexOf('users')).toBeLessThan(order.indexOf('festival_campaigns'));
    expect(order.slice(-2)).toEqual(['a_cycle', 'b_cycle']);
    expect(plan.cyclic).toEqual(['a_cycle', 'b_cycle', 'users']); // users references itself
  });

  it('copies only referenced global rows, clearing their pointers into tenant tables', () => {
    expect(plan.references.map((r) => r.table)).toEqual(['festivals', 'organizations']);
    const festivals = plan.references.find((r) => r.table === 'festivals')!;
    expect(festivals.via).toEqual([{ fromTable: 'festival_campaigns', fromColumn: 'festival_id', refColumn: 'id' }]);
    expect(festivals.nullColumns).toEqual(['created_by']);
    expect(plan.inbound).toEqual(['festivals.created_by → users']);
  });

  it('reports tables whose rows cannot be attributed', () => {
    expect(plan.unclassified).toEqual(['loose_settings']);
    expect(plan.problems).toEqual([]);
  });

  it('counts an unlinked unclassified table whole; a linked one only for rows of this organization or of none', () => {
    const cat: Catalog = {
      tables: [table('users', ['id', 'organization_id']), table('loose', ['id']), table('daily_task_entries', ['id', 'user_id', 'last_edited_by'])],
      foreignKeys: [
        { table: 'daily_task_entries', columns: ['user_id'], refTable: 'users', refColumns: ['id'] },
        { table: 'daily_task_entries', columns: ['last_edited_by'], refTable: 'users', refColumns: ['id'] }
      ]
    };
    expect(unclassifiedRowsSql('loose', cat, ['users'])).toBe('SELECT COUNT(*)::bigint AS n FROM "loose"');
    const sql = unclassifiedRowsSql('daily_task_entries', cat, ['users']).replace(/\s+/g, ' ');
    expect(sql).toBe(
      'SELECT COUNT(*)::bigint AS n FROM "daily_task_entries" t WHERE ' +
        '(EXISTS (SELECT 1 FROM "users" p0 WHERE p0."id" = t."user_id" AND p0."organization_id" = :orgId) OR ' +
        'EXISTS (SELECT 1 FROM "users" p1 WHERE p1."id" = t."last_edited_by" AND p1."organization_id" = :orgId)) ' +
        'OR (t."user_id" IS NULL AND t."last_edited_by" IS NULL)'
    );
    // A link to a table that is not an organization's does not attribute anything.
    expect(unclassifiedRowsSql('daily_task_entries', cat, [])).toBe('SELECT COUNT(*)::bigint AS n FROM "daily_task_entries"');
  });

  it('refuses multi-column foreign keys to global tables', () => {
    const p = buildCopyPlan({
      tables: [table('organizations', ['id', 'region']), table('x', ['id', 'organization_id', 'region'])],
      foreignKeys: [{ table: 'x', columns: ['organization_id', 'region'], refTable: 'organizations', refColumns: ['id', 'region'] }]
    });
    expect(p.problems.join()).toMatch(/multi-column/);
  });

  it('compares checksums and schemas table by table', () => {
    expect(checksumMismatches({ a: { rows: 1, checksum: 'x' }, b: { rows: 2, checksum: 'y' } }, { a: { rows: 1, checksum: 'x' }, b: { rows: 2, checksum: 'z' } })).toEqual(['b']);
    expect(checksumMismatches({ a: { rows: 1, checksum: 'x' } }, {})).toEqual(['a']);
    expect(checksumMismatches({ a: { rows: 1, checksum: 'x' } }, { a: { rows: 2, checksum: 'x' } })).toEqual(['a']);
    const target: Catalog = { tables: [table('users', ['email', 'id', 'organization_id', 'manager_id']), table('leaves', ['id', 'organization_id'])], foreignKeys: [] };
    expect(schemaMismatches(['users', 'leaves', 'festival_campaigns'], catalog, target)).toEqual([
      'leaves: columns differ',
      'festival_campaigns: missing in the target database'
    ]);
  });
});

describe('lining NANTA’s database up with this build’s schema', () => {
  const source: Catalog = {
    tables: [
      table('users', ['id', 'organization_id', 'email', 'demo_sync'], { primaryKey: ['id'], sequenced: [] }),
      table('travel', ['id', 'organization_id', 'expense_note']),
      table('close_requests', ['id', 'organization_id'])
    ],
    foreignKeys: []
  };
  const target: Catalog = {
    tables: [table('users', ['id', 'organization_id', 'email', 'new_col'], { primaryKey: ['id'] }), table('travel', ['id', 'organization_id'])],
    foreignKeys: []
  };

  it('keeps only columns both sides have, and names every leftover', () => {
    const a = alignSchemas(['users', 'travel', 'close_requests'], source, target);
    expect(a.tables.map((t) => [t.name, t.columns])).toEqual([
      ['users', ['id', 'organization_id', 'email']],
      ['travel', ['id', 'organization_id']]
    ]);
    expect(a.missingTables).toEqual(['close_requests']);
    expect(a.sourceOnlyColumns).toEqual({ users: ['demo_sync'], travel: ['expense_note'] });
    expect(a.targetOnlyColumns).toEqual({ users: ['new_col'] });
    expect(a.tables[0].primaryKey).toEqual(['id']);
  });

  it('identical schemas line up unchanged', () => {
    const a = alignSchemas(['users'], target, target);
    expect(a.tables[0]).toEqual(target.tables[0]);
    expect(a.missingTables).toEqual([]);
    expect(a.sourceOnlyColumns).toEqual({});
  });

  it('counts the organization’s data in leftovers; a constant default is not data', () => {
    const users = source.tables[0];
    expect(leftoverDataSql(source.tables[2], null)).toBe('SELECT COUNT(*)::bigint AS n FROM "close_requests" WHERE "organization_id" = :orgId');
    expect(leftoverDataSql(users, [{ name: 'demo_sync', default: 'false' }])).toBe(
      'SELECT COUNT(*)::bigint AS n FROM "users" WHERE "organization_id" = :orgId AND (("demo_sync" IS NOT NULL AND "demo_sync" IS DISTINCT FROM false))'
    );
    expect(leftoverDataSql(users, [{ name: 'demo_sync', default: "'[]'::jsonb" }])).toContain(`IS DISTINCT FROM '[]'::jsonb`);
    // A function default (now(), nextval()) can't be compared: any value counts.
    expect(leftoverDataSql(users, [{ name: 'demo_sync', default: 'now()' }])).toMatch(/AND \("demo_sync" IS NOT NULL\)$/);
    expect(leftoverDataSql(users, [{ name: 'demo_sync', default: null }, { name: 'email', default: "''::text" }])).toContain('"demo_sync" IS NOT NULL OR ("email" IS NOT NULL AND "email" IS DISTINCT FROM \'\'::text)');
    expect(leftoverDataSql(table('loose', ['id']), null)).toBeNull();
  });
});

describe('copier SQL', () => {
  const users = table('users', ['id', 'organization_id', 'email', 'full_name'], { generated: ['full_name'] });

  it('moves rows as PostgreSQL-built JSON and never inserts generated columns', () => {
    expect(copyColumns(users)).toEqual(['email', 'id', 'organization_id']);
    const ins = insertSql(users);
    expect(ins).toContain('json_populate_recordset(NULL::"users", $1::json)');
    expect(ins).not.toContain('full_name');
    expect(ins).not.toContain('ON CONFLICT');
    expect(insertSql({ ...users, identityAlways: true })).toContain('OVERRIDING SYSTEM VALUE');
    expect(batchSql(users)).toMatch(/WHERE s\."organization_id" = :orgId ORDER BY s\."id" LIMIT :limit OFFSET :offset/);
  });

  it('checksums every column, in primary-key order, for one organization', () => {
    const sql = checksumSql(users);
    expect(sql).toContain('"email", "full_name", "id", "organization_id"');
    expect(sql).toContain('ORDER BY x."id"');
    expect(sql).toContain('WHERE "organization_id" = :orgId');
    expect(rowOrder(table('t', ['a'], { primaryKey: [] }))).toBe('md5(row_to_json(x)::text)');
  });

  it('quotes identifiers', () => {
    expect(insertSql(table('we"ird', ['id', 'organization_id']))).toContain('"we""ird"');
  });

  it('reference copies keep existing target rows and clear pointers into tenant tables', () => {
    const plan = buildCopyPlan(catalog);
    const festivals = plan.references.find((r) => r.table === 'festivals')!;
    const sql = referenceSql(festivals, catalog.tables.find((t) => t.name === 'festivals')!);
    expect(sql).toContain('NULL AS "created_by"');
    expect(sql).toContain('r."id" IN (SELECT f."festival_id" FROM "festival_campaigns" f WHERE f."organization_id" = :orgId');
    expect(insertSql(table('festivals', ['id']), true)).toContain('ON CONFLICT DO NOTHING');
  });
});

/** A Conn that records statements and answers batch selects from a queue. */
function fakeConn(label: string, opts: { batches?: { data: string; n: number }[]; refuseRelax?: boolean; deleted?: number } = {}) {
  const log: { sql: string; options?: QueryOptions }[] = [];
  const batches = [...(opts.batches ?? [])];
  const conn: Conn = {
    label,
    async select<T>(sql: string, options?: QueryOptions) {
      log.push({ sql, options });
      if (sql.includes('json_agg')) return [batches.shift() ?? { data: '[]', n: 0 }] as T[];
      if (sql.includes('pg_get_serial_sequence')) return [{ seq: '"public"."users_id_seq"' }] as T[];
      if (sql.includes('DELETE FROM')) return [{ n: opts.deleted ?? 1 }] as T[];
      return [] as T[];
    },
    async exec(sql: string, options?: QueryOptions) {
      log.push({ sql, options });
      if (opts.refuseRelax && sql.includes('session_replication_role')) throw new Error('permission denied');
    },
    async transaction<T>(fn: (c: Conn) => Promise<T>) {
      log.push({ sql: 'BEGIN' });
      const out = await fn(conn);
      log.push({ sql: 'COMMIT' });
      return out;
    }
  };
  return { conn, log };
}

describe('copier', () => {
  const users = table('users', ['id', 'organization_id'], { sequenced: ['id'] });

  it('copies in batches until a short one, then moves the sequence forward', async () => {
    const source = fakeConn('shared', { batches: [{ data: '[1]', n: 500 }, { data: '[2]', n: 3 }] });
    const target = fakeConn('dedicated');
    expect(await copyTable(source.conn, target.conn, users, ORG, false)).toBe(503);
    const offsets = source.log.filter((l) => l.sql.includes('json_agg')).map((l) => l.options?.replacements?.offset);
    expect(offsets).toEqual([0, 500]);
    const inserts = target.log.filter((l) => l.sql.startsWith('INSERT'));
    expect(inserts.map((l) => l.options?.bind)).toEqual([['[1]'], ['[2]']]);
    expect(target.log.some((l) => l.sql.includes('setval') && l.sql.includes('GREATEST'))).toBe(true);
    expect(target.log.some((l) => l.sql.includes('session_replication_role'))).toBe(false);
  });

  it('suspends foreign-key checks only for cyclic tables', async () => {
    const target = fakeConn('dedicated');
    await copyTable(fakeConn('shared').conn, target.conn, users, ORG, true);
    expect(target.log.some((l) => l.sql.includes('session_replication_role = replica'))).toBe(true);
  });

  it('deletes children before parents', async () => {
    const { conn, log } = fakeConn('dedicated');
    expect(await deleteOrgRows(conn, [table('users', ['id']), table('leaves', ['id'])], ORG)).toBe(2);
    const order = log.filter((l) => l.sql.includes('DELETE FROM')).map((l) => l.sql.match(/DELETE FROM "(\w+)"/)![1]);
    expect(order).toEqual(['leaves', 'users']);
  });

  it('refuses to delete, changing nothing, when other tables point in and FK actions cannot be suspended', async () => {
    const { conn, log } = fakeConn('shared', { refuseRelax: true });
    await expect(deleteOrgRows(conn, [users], ORG, true)).rejects.toBeInstanceOf(ForeignKeyActionsError);
    expect(log.some((l) => l.sql.includes('DELETE FROM'))).toBe(false);
    // Without inbound references it proceeds with ordinary checks.
    const plain = fakeConn('shared', { refuseRelax: true });
    expect(await deleteOrgRows(plain.conn, [users], ORG, false)).toBe(1);
  });
});

describe('write locks', () => {
  let locks: { organization_id: string; kind: 'migrating' | 'source_retained' }[] = [];
  beforeEach(() => {
    locks = [];
    __resetWriteLocksForTests(async () => locks);
  });

  it('recognises writes', () => {
    for (const sql of [
      'INSERT INTO users VALUES (1)',
      '  update users set a = 1',
      '/* x */ DELETE FROM users',
      '-- note\nTRUNCATE users',
      'WITH d AS (DELETE FROM users RETURNING 1) SELECT COUNT(*) FROM d',
      'WITH x AS (SELECT 1) UPDATE users SET a = 1',
      'ALTER TABLE users ADD COLUMN x int'
    ]) expect(isWriteStatement(sql), sql).toBe(true);
    for (const sql of ['SELECT 1', 'SELECT * FROM users FOR UPDATE', 'WITH x AS (SELECT 1) SELECT * FROM x', 'START TRANSACTION', 'COMMIT', "SET LOCAL TIME ZONE 'UTC'"]) {
      expect(isWriteStatement(sql), sql).toBe(false);
    }
    expect(isWriteStatement('SELECT 1', 'UPSERT')).toBe(true);
    expect(isWriteStatement({ query: 'INSERT INTO x VALUES (1)' })).toBe(true);
  });

  it('migrating blocks writes everywhere; source_retained only on the shared database', () => {
    expect(writeRefused('migrating', true)).toBe(true);
    expect(writeRefused('migrating', false)).toBe(true);
    expect(writeRefused('source_retained', true)).toBe(true);
    expect(writeRefused('source_retained', false)).toBe(false);
    expect(writeRefused(undefined, true)).toBe(false);
  });

  function guarded(onShared: boolean) {
    const query = vi.fn(async () => 'ran');
    const db = { query };
    installWriteGuard(db, onShared);
    installWriteGuard(db, onShared); // idempotent
    return { db, query };
  }

  it('refuses a locked organization’s writes before they are sent, and lets reads through', async () => {
    locks = [{ organization_id: ORG, kind: 'migrating' }];
    const { db, query } = guarded(true);
    await expect(runAsOrg(ORG, () => db.query('INSERT INTO leaves VALUES (1)'))).rejects.toBeInstanceOf(OrgWriteLockedError);
    await expect(runAsOrg(ORG, () => db.query('UPDATE users SET a = 1', { type: 'UPDATE' }))).rejects.toThrow(/being moved/);
    expect(query).not.toHaveBeenCalled();
    expect(await runAsOrg(ORG, () => db.query('SELECT * FROM leaves'))).toBe('ran');
    expect(await runAsOrg(OTHER, () => db.query('INSERT INTO leaves VALUES (1)'))).toBe('ran');
    // The copier itself runs unscoped.
    expect(await runUnscoped(() => db.query('INSERT INTO leaves VALUES (1)'))).toBe('ran');
    expect(query).toHaveBeenCalledTimes(3);
  });

  it('also guards writes of a request whose organization comes from its signed header — but not control-plane work inside it', async () => {
    locks = [{ organization_id: ORG, kind: 'migrating' }];
    requestOrg.id = ORG;
    try {
      const { db, query } = guarded(true);
      await expect(db.query('DELETE FROM leaves')).rejects.toBeInstanceOf(OrgWriteLockedError);
      expect(await runUnscoped(() => db.query('DELETE FROM leaves'))).toBe('ran');
      expect(query).toHaveBeenCalledTimes(1);
    } finally {
      requestOrg.id = null;
    }
  });

  it('after cut-over, the retained shared rows are read-only but the dedicated database takes writes', async () => {
    locks = [{ organization_id: ORG, kind: 'source_retained' }];
    await expect(runAsOrg(ORG, () => guarded(true).db.query('INSERT INTO x VALUES (1)'))).rejects.toBeInstanceOf(OrgWriteLockedError);
    expect(await runAsOrg(ORG, () => guarded(false).db.query('INSERT INTO x VALUES (1)'))).toBe('ran');
  });

  it('reaches the user as 423 with a readable message', async () => {
    const { apiErrorResponse } = await import('../../lib/apiError');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = apiErrorResponse(new OrgWriteLockedError());
    spy.mockRestore();
    expect(response.status).toBe(423);
    expect((await response.json()).error).toMatch(/being moved to a new database/);
  });

  it('applies a change made in this process at once', async () => {
    expect(await orgWriteLock(ORG)).toBeNull();
    noteWriteLock(ORG, 'migrating');
    expect(await orgWriteLock(ORG)).toBe('migrating');
    noteWriteLock(ORG, null);
    expect(await orgWriteLock(ORG)).toBeNull();
  });

  it('fails closed when the lock state cannot be read', async () => {
    __resetWriteLocksForTests(async () => {
      throw new Error('connection refused');
    });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { db, query } = guarded(true);
    await expect(runAsOrg(ORG, () => db.query('INSERT INTO x VALUES (1)'))).rejects.toBeInstanceOf(OrgWriteLockedError);
    expect(query).not.toHaveBeenCalled();
    expect(await runAsOrg(ORG, () => db.query('SELECT 1'))).toBe('ran');
    spy.mockRestore();
  });
});

describe('platform reads across databases', () => {
  afterEach(() => {
    vi.doUnmock('../../lib/infrastructure/databaseRouter');
    vi.doUnmock('../../lib/infrastructure/controlPlane');
    vi.resetModules();
  });

  it('drops retained shared rows of moved organizations and keeps each dedicated database’s own rows', async () => {
    const ORG_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    vi.resetModules();
    vi.doMock('../../lib/infrastructure/controlPlane', () => ({
      controlPlaneSequelize: () => ({ query: async () => [{ org: ORG, n: 5 }, { org: OTHER, n: 7 }, { org: ORG_C, n: 9 }] })
    }));
    vi.doMock('../../lib/infrastructure/databaseRouter', () => ({
      activeDedicatedBundles: async () => [
        // Its database also holds a stray row of another organization: ignored.
        { orgId: ORG, sequelize: { query: async () => [{ org: ORG, n: 6 }, { org: OTHER, n: 100 }] } },
        { orgId: ORG_C, sequelize: null, error: 'circuit open' }
      ]
    }));
    const { selectAcrossDatabases } = await import('../../lib/infrastructure/crossDatabase');
    const { rows, warnings } = await selectAcrossDatabases<{ org: string; n: number }>('SELECT org, n FROM t', {}, (r) => r.org);
    expect(rows).toEqual([{ org: OTHER, n: 7 }, { org: ORG, n: 6 }]);
    // An unavailable dedicated database is reported — never counted from its stale shared rows.
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/circuit open/);
  });
});
