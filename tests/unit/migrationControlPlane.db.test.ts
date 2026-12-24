import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The migration control plane in a REAL PostgreSQL (docs/enterprise-saas-audit.md §25).
// dbMigrationRunner.test.ts and dbMigrationRoundTrip.db.test.ts run the
// lifecycle against an in-memory control plane; this file runs the real
// migrationStore SQL and the runner's control-plane transactions against the
// app's migrated schema, with no mocks:
//   create → step updates (jsonb, bigint) → logs → one open move per
//   organization → cutOver (configuration active + version, cut_over record,
//   retention window, source_retained lock, all in one transaction) →
//   the lock cleared.
//
// The "dedicated" database here is the same test database: the point is the
// control plane. The data plane is covered by dbMigrationRoundTrip.db.test.ts.
//
// Opt-in, and never against the app's own database (same rules as
// tenantIsolation.db.test.ts):
//   1. Create an empty Postgres database whose name contains "test".
//   2. Migrate it:  $env:DATABASE_URL = '<test url>'; npx sequelize-cli db:migrate
//   3. $env:TEST_DATABASE_URL = '<test url>'; npx vitest run tests/unit/migrationControlPlane.db.test.ts
// Without TEST_DATABASE_URL the suite is skipped. CI sets it.

const TEST_URL = process.env.TEST_DATABASE_URL || '';

function refusal(): string | null {
  if (!TEST_URL) return 'TEST_DATABASE_URL is not set';
  let test: URL;
  try {
    test = new URL(TEST_URL);
  } catch {
    return 'TEST_DATABASE_URL is not a URL';
  }
  const dbName = test.pathname.replace(/^\//, '');
  if (!/test/i.test(dbName)) return `database "${dbName}" does not contain "test" in its name`;
  const app = process.env.UNIT_TEST_APP_DATABASE_URL;
  if (app) {
    try {
      const a = new URL(app);
      if (a.hostname === test.hostname && a.port === test.port && a.pathname === test.pathname) return 'TEST_DATABASE_URL points at the same database as DATABASE_URL';
    } catch {
      /* unparsable: cannot be the same database */
    }
  }
  return null;
}

const refused = refusal();
if (refused && TEST_URL) throw new Error(`Refusing to run the migration control-plane suite: ${refused}.`);

const ORG = 'cccccccc-0000-4000-8000-00000000000c';
const SLUG = 'cp-sql-test';

type Db = typeof import('../../lib/db');
type Ctx = typeof import('../../lib/tenant/context');
type Store = typeof import('../../lib/infrastructure/migration/migrationStore');
type Runner = typeof import('../../lib/infrastructure/migration/runner');

describe.skipIf(Boolean(refused))('migration control plane against a real database', () => {
  let dbm: Db;
  let ctx: Ctx;
  let store: Store;
  let runner: Runner;
  let deps: import('../../lib/infrastructure/migration/runner').MigrationDeps;
  let id = '';

  const one = async <T,>(sql: string, replacements: Record<string, unknown> = {}): Promise<T> => {
    const rows = (await ctx.runUnscoped(() => dbm.sharedSequelize.query(sql, { replacements, type: 'SELECT' }))) as T[];
    return rows[0];
  };
  const run = (sql: string, replacements: Record<string, unknown> = {}) => ctx.runUnscoped(() => dbm.sharedSequelize.query(sql, { replacements }));

  async function cleanUp() {
    await run('DELETE FROM leads WHERE organization_id = :org', { org: ORG });
    // Cascades to the configuration, the migrations, their logs and the lock.
    await run('DELETE FROM organizations WHERE id = :org', { org: ORG });
  }

  beforeAll(async () => {
    // Before lib/db loads: the models (and the control plane) connect to the test database.
    process.env.DATABASE_URL = TEST_URL;
    dbm = await import('../../lib/db');
    ctx = await import('../../lib/tenant/context');
    store = await import('../../lib/infrastructure/migration/migrationStore');
    runner = await import('../../lib/infrastructure/migration/runner');
    const { sequelizeConn } = await import('../../lib/infrastructure/migration/conn');
    const { EXPECTED_SCHEMA_VERSION } = await import('../../lib/infrastructure/schemaVersion');

    await cleanUp();
    await run(`INSERT INTO organizations (id, slug, name, status) VALUES (:org, :slug, :slug, 'active')`, { org: ORG, slug: SLUG });
    // A dedicated configuration ready for cut-over. The secret is a reference, never a password.
    await run(
      `INSERT INTO organization_database_configs (organization_id, mode, host, database_name, username, secret_ref, status, version, schema_version)
       VALUES (:org, 'dedicated', 'db.invalid', 'mx_unused', 'mx_unused', 'env:MX_CONTROL_PLANE_TEST_UNUSED', 'ready', 3, :schema)`,
      { org: ORG, schema: EXPECTED_SCHEMA_VERSION }
    );
    // One row of this organization, so the cut-over checksums cover real data.
    await ctx.runAsOrg(ORG, () => dbm.db.Lead.create({ name: 'Control-plane test lead', company: 'CP Corp' }));

    const conn = sequelizeConn(dbm.sharedSequelize, 'shared');
    deps = {
      source: () => conn,
      target: () => ({ conn, close: async () => undefined }),
      testTarget: async () => ({ ok: true, latencyMs: 1, serverVersion: 'test', tls: true, schemaVersion: EXPECTED_SCHEMA_VERSION, message: 'ok' }),
      graceMs: 0,
      routingEnabled: () => true,
      afterRoutingChange: async () => undefined
    };
  });

  afterAll(async () => {
    if (!dbm) return;
    await cleanUp().catch(() => undefined);
    await dbm.sharedSequelize.close();
  });

  it('creates a migration and records its steps, jsonb and bigint included', async () => {
    id = await store.migrationTxn((t) => store.createMigration(ORG, 3, 'cp-test', t));
    expect(await store.findMigration(id)).toMatchObject({ organization_id: ORG, status: 'running', step: 'lock', config_version: 3, started_by: 'cp-test' });

    const sums = { leads: { rows: 1, checksum: 'abc' } };
    await store.updateMigration(id, {
      status: 'verified',
      step: 'verified',
      plan: { tenantTables: ['leads'], references: [], cyclic: [] },
      sourceChecksums: sums,
      targetChecksums: sums,
      rowsCopied: 1
    });
    const m = await store.findMigration(id);
    expect(m).toMatchObject({ status: 'verified', step: 'verified', plan: { tenantTables: ['leads'] }, source_checksums: sums, target_checksums: sums, finished_at: null });
    expect(Number(m!.rows_copied)).toBe(1);

    await store.logMigration(id, 'verify', 'info', 'Verified.', { tables: 1 });
    expect((await store.listMigrationLogs(id)).map((l) => [l.step, l.level, l.message])).toEqual([['verify', 'info', 'Verified.']]);
    expect(await one(`SELECT details FROM database_migration_logs WHERE migration_id = :id`, { id })).toEqual({ details: { tables: 1 } });
  });

  it('allows one open move per organization, and refuses an unknown status', async () => {
    await expect(store.migrationTxn((t) => store.createMigration(ORG, 3, 'cp-test', t))).rejects.toThrow();
    expect((await store.openMigration(ORG))?.id).toBe(id);
    await expect(store.updateMigration(id, { status: 'bogus' })).rejects.toThrow();
    expect((await store.findMigration(id))?.status).toBe('verified');
  });

  it('cuts over in one control-plane transaction', async () => {
    const before = Date.now();
    await runner.cutOver(id, 'cp-test', deps);
    const m = (await store.findMigration(id))!;
    expect(m).toMatchObject({ status: 'cut_over', step: 'retaining_source', cut_over_by: 'cp-test' });
    expect(m.source_checksums).toEqual(m.target_checksums);
    expect(m.source_checksums?.leads.rows).toBe(1);
    // The rollback window: RETENTION_DAYS from now, computed by the database.
    const days = (new Date(m.retain_until!).getTime() - before) / 86_400_000;
    expect(days).toBeGreaterThan(runner.RETENTION_DAYS - 0.01);
    expect(days).toBeLessThan(runner.RETENTION_DAYS + 0.01);
    expect(await one(`SELECT status, version FROM organization_database_configs WHERE organization_id = :org`, { org: ORG })).toEqual({ status: 'active', version: 4 });
    expect(await store.writeLockOf(ORG)).toMatchObject({ kind: 'source_retained', migration_id: id });

    await expect(runner.cutOver(id, 'cp-test', deps)).rejects.toThrow('Only a verified migration can be cut over.');
  });

  it('clears a write lock', async () => {
    await store.migrationTxn((t) => store.clearWriteLock(ORG, t));
    expect(await store.writeLockOf(ORG)).toBeNull();
  });
});
