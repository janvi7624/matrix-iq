import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EXPECTED_SCHEMA_VERSION } from '../../lib/infrastructure/schemaVersion';
import type { MigrationDeps } from '../../lib/infrastructure/migration/runner';
import type { Conn } from '../../lib/infrastructure/migration/conn';
import type { Catalog, TableChecksum, TableInfo } from '../../lib/infrastructure/migration/plan';

// Phase 6 — the migration lifecycle (docs/enterprise-saas-audit.md §14):
// start → verify → cut over → roll back / abort, and what each failure leaves
// behind. The control plane is an in-memory store; the two databases are
// in-memory "row sets" behind a mocked copier. The SQL itself is covered in
// dbMigration.test.ts; a real round trip is tests/unit/dbMigrationRoundTrip.db.test.ts.

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

/* ------------------------------ control plane ------------------------------ */

type Row = Record<string, unknown> & { id: string; status: string };
const cp = vi.hoisted(() => ({
  migrations: new Map<string, Row>(),
  logs: [] as { id: string; step: string; level: string; message: string }[],
  lock: null as null | { kind: string; migration_id: string },
  config: { status: 'ready', version: 3 } as { status: string; version: number },
  seq: 0
}));

vi.mock('../../lib/infrastructure/migration/migrationStore', () => {
  class MigrationStateError extends Error {}
  const OPEN = ['running', 'verified', 'cut_over', 'rolling_back'];
  const apply = (id: string, patch: Record<string, unknown>) => {
    const m = cp.migrations.get(id)!;
    for (const [k, v] of Object.entries(patch)) {
      const key = { sourceChecksums: 'source_checksums', targetChecksums: 'target_checksums', rowsCopied: 'rows_copied' }[k] ?? k;
      if (k !== 'finished') m[key] = v;
    }
    m.updated_at = new Date().toISOString();
  };
  return {
    MigrationStateError,
    migrationTxn: async (fn: (t: unknown) => Promise<unknown>) => {
      const after: (() => void)[] = [];
      // Like a real transaction: an error undoes what it changed.
      const saved = { migrations: new Map([...cp.migrations].map(([k, v]) => [k, { ...v }])), lock: cp.lock, config: { ...cp.config } };
      try {
        const out = await fn({ afterCommit: (f: () => void) => after.push(f) });
        after.forEach((f) => f());
        return out;
      } catch (error) {
        cp.migrations.clear();
        for (const [k, v] of saved.migrations) cp.migrations.set(k, v);
        cp.lock = saved.lock;
        cp.config = saved.config;
        throw error;
      }
    },
    findMigration: async (id: string) => (cp.migrations.has(id) ? { ...cp.migrations.get(id)! } : null),
    openMigration: async (orgId: string) => [...cp.migrations.values()].find((m) => m.organization_id === orgId && OPEN.includes(m.status)) ?? null,
    createMigration: async (orgId: string, configVersion: number, by: string) => {
      const id = `m${++cp.seq}`;
      cp.migrations.set(id, { id, organization_id: orgId, config_version: configVersion, status: 'running', step: 'lock', started_by: by, plan: null, updated_at: new Date().toISOString() });
      return id;
    },
    updateMigration: async (id: string, patch: Record<string, unknown>) => apply(id, patch),
    logMigration: async (id: string, step: string, level: string, message: string) => void cp.logs.push({ id, step, level, message }),
    setWriteLock: async (_o: string, kind: string, migration_id: string) => {
      cp.lock = { kind, migration_id };
    },
    clearWriteLock: async () => void (cp.lock = null)
  };
});

vi.mock('../../lib/infrastructure/controlPlane', () => ({
  controlPlaneSequelize: () => ({
    query: async (sql: string, opts: { replacements: Record<string, unknown> }) => {
      const r = opts.replacements;
      if (sql.includes("SET status = 'active'")) {
        if (cp.config.status !== 'ready' || cp.config.version !== r.version) return [];
        cp.config = { status: 'active', version: cp.config.version + 1 };
        return [{ version: cp.config.version }];
      }
      if (sql.includes("SET status = 'ready'")) {
        cp.config = { status: 'ready', version: cp.config.version + 1 };
        return [];
      }
      if (sql.includes("SET status = 'cut_over'")) {
        const m = cp.migrations.get(String(r.id))!;
        Object.assign(m, { status: 'cut_over', step: 'retaining_source', cut_over_by: r.by, retain_until: 'later', source_checksums: JSON.parse(String(r.s)), target_checksums: JSON.parse(String(r.t)) });
        return [];
      }
      throw new Error(`unexpected control-plane SQL: ${sql}`);
    }
  })
}));

vi.mock('../../lib/infrastructure/databaseConfigStore', () => ({
  getDatabaseConfigRow: async () => ({ status: cp.config.status, version: cp.config.version }),
  toTarget: () => ({ orgId: ORG, tlsMode: 'verify-full' })
}));
vi.mock('../../lib/infrastructure/connectionTest', () => ({ testDatabaseTarget: vi.fn() }));
vi.mock('../../lib/infrastructure/dedicatedBundle', () => ({ createDedicatedSequelize: vi.fn() }));
vi.mock('../../lib/infrastructure/databaseRouter', () => ({ dedicatedDatabasesEnabled: () => true, refreshRoutingSnapshot: vi.fn(), retireOrgPool: vi.fn() }));

/* ------------------------------- databases -------------------------------- */

// Each database: table → this organization's rows (as strings). Checksum = rows joined.
type Db = { label: string; tables: Map<string, string[]>; failInsertInto?: string; dropsLastRow?: boolean; catalog?: Catalog; leftoverRows?: number; selects?: string[] };
const dbs = vi.hoisted(() => ({ shared: null as unknown as Db, dedicated: null as unknown as Db, relaxRefused: false, onCopy: undefined as undefined | ((table: string) => void) }));
const conn = (db: Db) =>
  ({
    label: db.label,
    db,
    // Only the leftover checks query directly: column defaults, and the organization's rows in a leftover.
    select: async (sql: string) => {
      (db.selects ??= []).push(sql);
      if (sql.includes('information_schema.columns')) return [{ table_name: 'users', column_name: 'sync', column_default: 'false' }];
      return [{ n: String(db.leftoverRows ?? 0) }];
    }
  }) as unknown as Conn;
const dbOf = (c: Conn) => (c as unknown as { db: Db }).db;

const TABLES = ['users', 'leaves'];
const info = (name: string): TableInfo => ({ name, columns: ['id', 'organization_id'], generated: [], sequenced: [], identityAlways: false, primaryKey: ['id'] });
const CATALOG: Catalog = { tables: TABLES.map(info), foreignKeys: [{ table: 'leaves', columns: ['user_id'], refTable: 'users', refColumns: ['id'] }] };

vi.mock('../../lib/infrastructure/migration/catalog', () => ({ readCatalog: async (c: Conn) => dbOf(c).catalog ?? CATALOG }));
vi.mock('../../lib/infrastructure/migration/copier', async () => {
  const actual = await vi.importActual<typeof import('../../lib/infrastructure/migration/copier')>('../../lib/infrastructure/migration/copier');
  const sum = (db: Db, t: string): TableChecksum => ({ rows: (db.tables.get(t) ?? []).length, checksum: (db.tables.get(t) ?? []).join('|') });
  return {
    ForeignKeyActionsError: actual.ForeignKeyActionsError,
    checksumTables: async (c: Conn, infos: TableInfo[]) => Object.fromEntries(infos.map((i) => [i.name, sum(dbOf(c), i.name)])),
    orgRowCounts: async (c: Conn, infos: TableInfo[]) =>
      Object.fromEntries(infos.map((i) => [i.name, (dbOf(c).tables.get(i.name) ?? []).length]).filter(([, n]) => n)),
    copyReferences: async () => 0,
    copyTable: async (from: Conn, to: Conn, i: TableInfo) => {
      dbs.onCopy?.(i.name);
      const rows = dbOf(from).tables.get(i.name) ?? [];
      if (dbOf(to).failInsertInto === i.name) throw new Error('insert failed: postgres://user:secret@db.example.com/acme');
      const kept = dbOf(to).dropsLastRow ? rows.slice(0, -1) : rows;
      dbOf(to).tables.set(i.name, [...(dbOf(to).tables.get(i.name) ?? []), ...kept]);
      return rows.length;
    },
    inboundKeys: actual.inboundKeys,
    // Copy back: rows added in place (existing kept), nothing removed.
    upsertTable: async (from: Conn, to: Conn, i: TableInfo) => {
      const rows = dbOf(from).tables.get(i.name) ?? [];
      if (dbOf(to).failInsertInto === i.name) throw new Error('insert failed: postgres://user:secret@db.example.com/acme');
      const existing = dbOf(to).tables.get(i.name) ?? [];
      const incoming = dbOf(to).dropsLastRow ? rows.slice(0, -1) : rows;
      dbOf(to).tables.set(i.name, [...existing, ...incoming.filter((r) => !existing.includes(r))]);
      return rows.length;
    },
    // Rows the source no longer has; refused when a NANTA-wide table points at them and FK actions can't be suspended.
    removeStaleRows: async (from: Conn, to: Conn, infos: TableInfo[], _o: string, inbound: Map<string, unknown[]>) => {
      let n = 0;
      for (const i of [...infos].reverse()) {
        const keep = dbOf(from).tables.get(i.name) ?? [];
        const rows = dbOf(to).tables.get(i.name) ?? [];
        const stale = rows.filter((r) => !keep.includes(r));
        if (!stale.length) continue;
        if (dbs.relaxRefused && inbound.get(i.name)?.length) throw new actual.StaleRowsReferencedError(`festivals.created_by → ${i.name}: ${stale.length}`);
        dbOf(to).tables.set(i.name, rows.filter((r) => keep.includes(r)));
        n += stale.length;
      }
      return n;
    },
    deleteOrgRows: async (c: Conn, infos: TableInfo[], _o: string, requireRelaxed = false) => {
      if (requireRelaxed && dbs.relaxRefused) throw new actual.ForeignKeyActionsError(c.label);
      let n = 0;
      for (const i of infos) {
        n += (dbOf(c).tables.get(i.name) ?? []).length;
        dbOf(c).tables.delete(i.name);
      }
      return n;
    }
  };
});

const { startMigration, cutOver, startRollback, keepOwnDatabase, abortMigration, migrationProgress } = await import('../../lib/infrastructure/migration/runner');

function deps(over: Partial<MigrationDeps> = {}): MigrationDeps & { closed: number } {
  const d = {
    closed: 0,
    source: () => conn(dbs.shared),
    target: () => ({ conn: conn(dbs.dedicated), close: async () => void d.closed++ }),
    testTarget: async () => ({ ok: true, message: 'ok', schemaVersion: EXPECTED_SCHEMA_VERSION, tls: true, serverVersion: 'PostgreSQL 16' }),
    graceMs: 0,
    routingEnabled: () => true,
    afterRoutingChange: vi.fn(async () => undefined),
    ...over
  };
  return d as MigrationDeps & { closed: number };
}

beforeEach(() => {
  cp.migrations.clear();
  cp.logs.length = 0;
  cp.lock = null;
  cp.config = { status: 'ready', version: 3 };
  dbs.relaxRefused = false;
  dbs.shared = { label: 'shared', tables: new Map([['users', ['u1', 'u2']], ['leaves', ['l1']]]) };
  dbs.dedicated = { label: 'dedicated', tables: new Map() };
});

const status = (id: string) => cp.migrations.get(id)!.status;
const messages = () => cp.logs.map((l) => l.message).join('\n');

describe('migration lifecycle', () => {
  it('copies, verifies, cuts over and rolls back with matching checksums', async () => {
    const d = deps();
    const { id, done } = await startMigration(ORG, 'ops@nanta.example', d);
    expect(cp.lock).toEqual({ kind: 'migrating', migration_id: id });
    await done;
    expect(status(id)).toBe('verified');
    expect(cp.lock?.kind).toBe('migrating'); // still locked until cut-over / abort
    expect(dbs.dedicated.tables).toEqual(dbs.shared.tables);
    expect(cp.migrations.get(id)!.rows_copied).toBe(3);
    expect(cp.migrations.get(id)!.source_checksums).toEqual(cp.migrations.get(id)!.target_checksums);
    expect(d.closed).toBe(1);

    await cutOver(id, 'ops@nanta.example', d);
    expect(status(id)).toBe('cut_over');
    expect(cp.config).toEqual({ status: 'active', version: 4 });
    expect(cp.lock?.kind).toBe('source_retained');
    expect(d.afterRoutingChange).toHaveBeenCalledWith(ORG);
    // The shared rows are kept, never deleted.
    expect(dbs.shared.tables.get('users')).toEqual(['u1', 'u2']);

    // Work continues in the dedicated database …
    dbs.dedicated.tables.set('leaves', ['l1', 'l2']);
    const { done: back } = await startRollback(id, 'ops@nanta.example', d);
    expect(cp.lock?.kind).toBe('migrating');
    await back;
    // … and comes back to the shared database on rollback, verified.
    expect(status(id)).toBe('rolled_back');
    expect(dbs.shared.tables.get('leaves')).toEqual(['l1', 'l2']);
    expect(dbs.shared.tables.get('users')).toEqual(['u1', 'u2']);
    expect(cp.config).toEqual({ status: 'ready', version: 5 });
    expect(cp.lock).toBeNull();
    // The dedicated copy, now a verified duplicate, is removed so a new migration can start clean.
    expect(dbs.dedicated.tables.size).toBe(0);
    expect(messages()).toMatch(/Shared rows verified/);
  });

  it('"Move all data" (autoCutover) switches over as soon as the copy verifies', async () => {
    const d = deps();
    const { id, done } = await startMigration(ORG, 'ops', d, { autoCutover: true });
    await done;
    expect(status(id)).toBe('cut_over');
    expect(cp.config).toEqual({ status: 'active', version: 4 });
    expect(cp.lock?.kind).toBe('source_retained');
    expect(dbs.shared.tables.get('users')).toEqual(['u1', 'u2']);
  });

  it('autoCutover that is refused keeps the verified copy for a manual cut-over', async () => {
    const d = deps({ routingEnabled: () => false });
    const { id, done } = await startMigration(ORG, 'ops', d, { autoCutover: true });
    await done;
    expect(status(id)).toBe('verified');
    expect(dbs.dedicated.tables).toEqual(dbs.shared.tables); // the copy is not cleaned up
    expect(cp.config.status).toBe('ready');
    expect(messages()).toMatch(/Not switched over automatically: .*DEDICATED_DATABASES/);
  });

  it('reports live progress per table while copying, and none once finished', async () => {
    const seen: unknown[] = [];
    let id = '';
    dbs.onCopy = (table) => seen.push({ table, progress: migrationProgress(id) });
    const started = await startMigration(ORG, 'ops', deps());
    id = started.id;
    await started.done;
    dbs.onCopy = undefined;
    expect(seen.length).toBe(2);
    for (const s of seen as { table: string; progress: { phase: string; tablesTotal: number; currentTable: string } }[]) {
      expect(s.progress).toMatchObject({ phase: 'copy', tablesTotal: 2, currentTable: s.table });
    }
    expect((seen[1] as { progress: { tablesDone: number } }).progress.tablesDone).toBe(1);
    expect(migrationProgress(id)).toBeNull();
  });

  it('leftovers only NANTA’s database has (a table, a column) stay behind when this organization has no data in them', async () => {
    dbs.shared.catalog = {
      tables: [{ ...info('users'), columns: ['id', 'organization_id', 'sync'] }, info('leaves'), info('close_requests')],
      foreignKeys: CATALOG.foreignKeys
    };
    const d = deps();
    const { id, done } = await startMigration(ORG, 'ops', d, { autoCutover: true });
    await done;
    expect(status(id)).toBe('cut_over');
    expect(cp.migrations.get(id)!.plan).toMatchObject({ tenantTables: ['users', 'leaves'] });
    expect(messages()).toMatch(/Left in NANTA's database .*close_requests \(table not in this app's schema\); users\.sync/);
    // A column with a constant default only counts where it differs from that default.
    expect(dbs.shared.selects!.some((q) => q.includes('"sync" IS DISTINCT FROM false'))).toBe(true);
    // Rollback works on the same shared columns.
    await (await startRollback(id, 'ops', d)).done;
    expect(status(id)).toBe('rolled_back');
  });

  it('refuses when this organization has data in a leftover, and copies nothing', async () => {
    dbs.shared.catalog = { tables: [...CATALOG.tables, info('close_requests')], foreignKeys: CATALOG.foreignKeys };
    dbs.shared.leftoverRows = 3;
    const { id, done } = await startMigration(ORG, 'ops', deps());
    await done;
    expect(status(id)).toBe('failed');
    expect(String(cp.migrations.get(id)!.error)).toMatch(/has data in parts of NANTA's database that are not in this app's schema.*close_requests \(table not in this app's schema\): 3 row/);
    expect(dbs.dedicated.tables.size).toBe(0);
    expect(cp.lock).toBeNull();
    // Nothing was copied, so there was nothing to clean up (no misleading warning).
    expect(messages()).not.toMatch(/Could not remove the partial copy/);
  });

  it('without autoCutover the move waits at verified', async () => {
    const { id, done } = await startMigration(ORG, 'ops', deps());
    await done;
    expect(status(id)).toBe('verified');
  });

  it('rolls back without copying when nothing changed after cut-over', async () => {
    const d = deps();
    const { id, done } = await startMigration(ORG, 'ops', d);
    await done;
    await cutOver(id, 'ops', d);
    await (await startRollback(id, 'ops', d)).done;
    expect(status(id)).toBe('rolled_back');
    expect(messages()).toMatch(/No changes since cut-over/);
    expect(dbs.shared.tables.get('leaves')).toEqual(['l1']);
  });

  it('a failed copy removes what it wrote, unlocks, and never touches the shared database', async () => {
    dbs.dedicated.failInsertInto = 'leaves';
    const { id, done } = await startMigration(ORG, 'ops', deps());
    await done;
    expect(status(id)).toBe('failed');
    expect(cp.lock).toBeNull();
    expect(dbs.dedicated.tables.size).toBe(0); // the users already copied were removed
    expect(dbs.shared.tables.get('users')).toEqual(['u1', 'u2']);
    expect(cp.config.status).toBe('ready');
    // Connection strings never reach the log or the stored error.
    expect(messages()).not.toContain('secret');
    expect(String(cp.migrations.get(id)!.error)).toContain('[redacted]');
  });

  it('refuses a target that already holds the organization’s rows — and leaves them alone', async () => {
    dbs.dedicated.tables.set('users', ['u9']);
    const { id, done } = await startMigration(ORG, 'ops', deps());
    await done;
    expect(status(id)).toBe('failed');
    expect(String(cp.migrations.get(id)!.error)).toMatch(/already holds rows/);
    expect(dbs.dedicated.tables.get('users')).toEqual(['u9']);
    expect(cp.lock).toBeNull();
  });

  it('refuses a target that is unreachable, behind on schema, or unencrypted', async () => {
    for (const [outcome, pattern] of [
      [{ ok: false, message: 'timeout' }, /connection failed: timeout/i],
      [{ ok: true, message: 'ok', schemaVersion: '20200101000000-old.js', tls: true }, /schema is behind/],
      [{ ok: true, message: 'ok', schemaVersion: EXPECTED_SCHEMA_VERSION, tls: false }, /not encrypted/]
    ] as const) {
      cp.migrations.clear();
      const { id, done } = await startMigration(ORG, 'ops', deps({ testTarget: async () => outcome as never }));
      await done;
      expect(status(id)).toBe('failed');
      expect(String(cp.migrations.get(id)!.error)).toMatch(pattern);
      expect(dbs.dedicated.tables.size).toBe(0);
    }
  });

  it('only starts from a Ready configuration, one migration at a time', async () => {
    cp.config.status = 'unverified';
    await expect(startMigration(ORG, 'ops', deps())).rejects.toThrow(/must be Ready/);
    cp.config.status = 'ready';
    const { done } = await startMigration(ORG, 'ops', deps());
    await done;
    await expect(startMigration(ORG, 'ops', deps())).rejects.toThrow(/already open/);
  });

  it('will not cut over with routing off, or after anything changed', async () => {
    const d = deps();
    const { id, done } = await startMigration(ORG, 'ops', d);
    await done;
    await expect(cutOver(id, 'ops', deps({ routingEnabled: () => false }))).rejects.toThrow(/DEDICATED_DATABASES/);
    dbs.dedicated.tables.set('leaves', []);
    await expect(cutOver(id, 'ops', d)).rejects.toThrow(/Re-verification failed \(leaves\)/);
    dbs.dedicated.tables.set('leaves', ['l1']);
    cp.config.version = 9; // the configuration was edited meanwhile
    await expect(cutOver(id, 'ops', d)).rejects.toThrow(/configuration changed/);
    expect(status(id)).toBe('verified');
    expect(cp.config.status).toBe('ready');
  });

  it('abort removes the copy and unlocks; a cut-over migration can’t be aborted', async () => {
    const d = deps();
    const { id, done } = await startMigration(ORG, 'ops', d);
    await done;
    await abortMigration(id, 'ops', d);
    expect(status(id)).toBe('aborted');
    expect(cp.lock).toBeNull();
    expect(dbs.dedicated.tables.size).toBe(0);

    const second = await startMigration(ORG, 'ops', d);
    await second.done;
    await cutOver(second.id, 'ops', d);
    await expect(abortMigration(second.id, 'ops', d)).rejects.toThrow(/Only a verified/);
  });

  it('a rollback whose copy back does not verify stays locked, served from the dedicated database', async () => {
    const d = deps();
    const { id, done } = await startMigration(ORG, 'ops', d);
    await done;
    await cutOver(id, 'ops', d);
    dbs.dedicated.tables.set('leaves', ['l1', 'l2']);
    dbs.shared.dropsLastRow = true;
    await (await startRollback(id, 'ops', d)).done;
    expect(status(id)).toBe('rolling_back');
    expect(String(cp.migrations.get(id)!.error)).toMatch(/don't match .*leaves/);
    expect(cp.lock?.kind).toBe('migrating');
    expect(cp.config.status).toBe('active');
    // Nothing removed from the dedicated database, which still holds the truth.
    expect(dbs.dedicated.tables.get('leaves')).toEqual(['l1', 'l2']);
  });

  it('moves back without suspending FK actions when nothing was deleted: rows are added in place', async () => {
    const d = deps();
    const { id, done } = await startMigration(ORG, 'ops', d);
    await done;
    await cutOver(id, 'ops', d);
    dbs.dedicated.tables.set('leaves', ['l1', 'l2']);
    dbs.relaxRefused = true;
    CATALOG.foreignKeys.push({ table: 'festivals', columns: ['created_by'], refTable: 'users', refColumns: ['id'] });
    try {
      await (await startRollback(id, 'ops', d)).done;
      expect(status(id)).toBe('rolled_back');
      expect(dbs.shared.tables.get('leaves')).toEqual(['l1', 'l2']);
      expect(dbs.shared.tables.get('users')).toEqual(['u1', 'u2']);
    } finally {
      CATALOG.foreignKeys.pop();
    }
  });

  it('a failed rollback stays locked and can be retried', async () => {
    const d = deps();
    const { id, done } = await startMigration(ORG, 'ops', d);
    await done;
    await cutOver(id, 'ops', d);
    // u2 was deleted in the dedicated database, and a NANTA-wide table points at users.
    dbs.dedicated.tables.set('users', ['u1']);
    dbs.relaxRefused = true;
    CATALOG.foreignKeys.push({ table: 'festivals', columns: ['created_by'], refTable: 'users', refColumns: ['id'] });
    try {
      await (await startRollback(id, 'ops', d)).done;
      expect(status(id)).toBe('rolling_back');
      expect(cp.lock?.kind).toBe('migrating');
      expect(cp.config.status).toBe('active');
      expect(dbs.shared.tables.get('users')).toEqual(['u1', 'u2']); // not removed
      expect(String(cp.migrations.get(id)!.error)).toMatch(/still has other records pointing at them/);
      expect(messages()).toMatch(/Rollback failed; writes stay locked/);

      dbs.relaxRefused = false;
      await (await startRollback(id, 'ops', d)).done;
      expect(status(id)).toBe('rolled_back');
      expect(dbs.shared.tables.get('users')).toEqual(['u1']);
      expect(cp.lock).toBeNull();
    } finally {
      CATALOG.foreignKeys.pop();
    }
  });
});

describe('moving back in two steps: copy, then choose', () => {
  async function cutOverMove() {
    const d = deps();
    const { id, done } = await startMigration(ORG, 'ops', d);
    await done;
    await cutOver(id, 'ops', d);
    return { id, d };
  }

  it('copies and verifies, then keeps the organization on its own database until someone switches', async () => {
    const { id, d } = await cutOverMove();
    dbs.dedicated.tables.set('leaves', ['l1', 'l2']);
    const { done } = await startRollback(id, 'ops', d, { copyOnly: true });
    expect(cp.lock?.kind).toBe('migrating'); // writes locked while it copies
    await done;
    expect(cp.migrations.get(id)).toMatchObject({ status: 'cut_over', step: 'copied_back' });
    expect(dbs.shared.tables.get('leaves')).toEqual(['l1', 'l2']);
    expect(cp.config.status).toBe('active'); // still served from its own database
    expect(cp.lock?.kind).toBe('source_retained'); // writes unlocked
    expect(dbs.dedicated.tables.get('leaves')).toEqual(['l1', 'l2']); // their copy untouched
    expect(messages()).toMatch(/Choose: switch to NANTA's database, or keep theirs/);

    // "Switch to NANTA's database": nothing changed since, so it switches without copying again.
    await (await startRollback(id, 'ops', d)).done;
    expect(status(id)).toBe('rolled_back');
    expect(cp.config.status).toBe('ready');
    expect(cp.lock).toBeNull();
    expect(dbs.shared.tables.get('leaves')).toEqual(['l1', 'l2']);
  });

  it('"Keep their own database" changes nothing; moving back again later works', async () => {
    const { id, d } = await cutOverMove();
    dbs.dedicated.tables.set('leaves', ['l1', 'l2']);
    await (await startRollback(id, 'ops', d, { copyOnly: true })).done;
    expect(dbs.shared.tables.get('leaves')).toEqual(['l1', 'l2']);
    await keepOwnDatabase(id, 'ops');
    expect(cp.migrations.get(id)).toMatchObject({ status: 'cut_over', step: 'retaining_source' });
    expect(cp.config.status).toBe('active');
    expect(cp.lock?.kind).toBe('source_retained');
    await expect(keepOwnDatabase(id, 'ops')).rejects.toThrow(/no copy in NANTA/);

    // Work continued in their database; a later copy back brings NANTA's copy up to date.
    dbs.dedicated.tables.set('leaves', ['l1', 'l3']);
    await (await startRollback(id, 'ops', d, { copyOnly: true })).done;
    expect(cp.migrations.get(id)).toMatchObject({ status: 'cut_over', step: 'copied_back' });
    expect(dbs.shared.tables.get('leaves')).toEqual(['l1', 'l3']); // l2 removed: it was deleted there
  });

  it('a failed copy back leaves the organization on its own database, unlocked, and can be tried again', async () => {
    const { id, d } = await cutOverMove();
    dbs.dedicated.tables.set('leaves', ['l1', 'l2']);
    dbs.shared.failInsertInto = 'leaves';
    await (await startRollback(id, 'ops', d, { copyOnly: true })).done;
    expect(cp.migrations.get(id)).toMatchObject({ status: 'cut_over', step: 'retaining_source' });
    expect(String(cp.migrations.get(id)!.error)).toContain('[redacted]');
    expect(cp.config.status).toBe('active');
    expect(cp.lock?.kind).toBe('source_retained');
    expect(messages()).toMatch(/Copying back failed; the organization keeps using its own database/);

    dbs.shared.failInsertInto = undefined;
    await (await startRollback(id, 'ops', d, { copyOnly: true })).done;
    expect(cp.migrations.get(id)).toMatchObject({ status: 'cut_over', step: 'copied_back', error: null });
  });
});
