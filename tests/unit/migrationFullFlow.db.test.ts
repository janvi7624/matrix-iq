import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Sequelize } from 'sequelize';

// The whole move of an organization, end to end, on two REAL PostgreSQL
// databases (docs/enterprise-saas-audit.md §28), with the production runner
// and its production dependencies: the real connection test, the real
// dedicated pool, the real router and the real write guard. Only the
// 8-second wait for other processes to see a lock is skipped (one process here).
//
//   start → the target validated against the app's real schema → copy →
//   verify → writes refused while moving → cut over → the organization's
//   reads and writes routed to its dedicated database, shared writes refused →
//   roll back: what changed in the dedicated database copied home, verified,
//   the dedicated copy removed → served from the shared database again →
//   a second move, aborted.
//
// Databases, both migrated with this build's schema (CI creates them):
//   TEST_DATABASE_URL            the shared database (control plane + data)
//   TEST_DEDICATED_DATABASE_URL  the organization's dedicated database
// plus INFRA_ALLOW_LOCAL_TARGETS=1 for a target on localhost. Skipped without
// them. Never the app's own database: the same refusals as tenantIsolation.db.

const SHARED_URL = process.env.TEST_DATABASE_URL || '';
const DEDICATED_URL = process.env.TEST_DEDICATED_DATABASE_URL || '';

function refusal(): string | null {
  if (!SHARED_URL || !DEDICATED_URL) return 'TEST_DATABASE_URL and TEST_DEDICATED_DATABASE_URL are not both set';
  if (process.env.INFRA_ALLOW_LOCAL_TARGETS !== '1') return 'INFRA_ALLOW_LOCAL_TARGETS is not 1';
  let shared: URL;
  let dedicated: URL;
  try {
    shared = new URL(SHARED_URL);
    dedicated = new URL(DEDICATED_URL);
  } catch {
    return 'a test database URL is not a URL';
  }
  for (const u of [shared, dedicated]) {
    const name = u.pathname.replace(/^\//, '');
    if (!/test/i.test(name)) return `database "${name}" does not contain "test" in its name`;
  }
  if (shared.host === dedicated.host && shared.pathname === dedicated.pathname) return 'the two test databases are the same database';
  const app = process.env.UNIT_TEST_APP_DATABASE_URL;
  if (app) {
    try {
      const a = new URL(app);
      for (const u of [shared, dedicated]) if (a.host === u.host && a.pathname === u.pathname) return 'a test database is the app database';
    } catch {
      /* unparsable: cannot be the same database */
    }
  }
  return null;
}

const refused = refusal();
if (refused && SHARED_URL && DEDICATED_URL && process.env.INFRA_ALLOW_LOCAL_TARGETS === '1') throw new Error(`Refusing to run the full migration flow suite: ${refused}.`);

const ORG = 'dddddddd-0000-4000-8000-00000000000d';
const SLUG = 'full-flow-test';

type Db = typeof import('../../lib/db');
type Ctx = typeof import('../../lib/tenant/context');
type Store = typeof import('../../lib/infrastructure/migration/migrationStore');
type Runner = typeof import('../../lib/infrastructure/migration/runner');

// Each move copies and verifies every table, which can pass the default 5 seconds.
describe.skipIf(Boolean(refused))('moving an organization between two real databases', { timeout: 30_000 }, () => {
  let dbm: Db;
  let ctx: Ctx;
  let store: Store;
  let runner: Runner;
  let deps: import('../../lib/infrastructure/migration/runner').MigrationDeps;
  // A plain connection to the dedicated database, for looking at it directly.
  let dedicatedDb: Sequelize;
  let firstId = '';

  const sharedRun = (sql: string, replacements: Record<string, unknown> = {}) => ctx.runUnscoped(() => dbm.sharedSequelize.query(sql, { replacements }));
  const sharedOne = async <T,>(sql: string, replacements: Record<string, unknown> = {}) =>
    ((await ctx.runUnscoped(() => dbm.sharedSequelize.query(sql, { replacements, type: 'SELECT' }))) as T[])[0];
  const dedicatedOne = async <T,>(sql: string, replacements: Record<string, unknown> = {}) => ((await dedicatedDb.query(sql, { replacements, type: 'SELECT' })) as T[])[0];
  const count = async (where: 'shared' | 'dedicated', table: string) => {
    const sql = `SELECT COUNT(*)::int AS n FROM ${table} WHERE organization_id = :org`;
    return (where === 'shared' ? await sharedOne<{ n: number }>(sql, { org: ORG }) : await dedicatedOne<{ n: number }>(sql, { org: ORG })).n;
  };
  const leadNames = async (where: 'shared' | 'dedicated') => {
    const sql = 'SELECT name FROM leads WHERE organization_id = :org ORDER BY name';
    const rows = where === 'shared' ? await ctx.runUnscoped(() => dbm.sharedSequelize.query(sql, { replacements: { org: ORG }, type: 'SELECT' })) : await dedicatedDb.query(sql, { replacements: { org: ORG }, type: 'SELECT' });
    return (rows as { name: string }[]).map((r) => r.name);
  };

  // Every row of the organization, in every tenant table of both databases (model hooks may
  // have written more than the leads and departments), removed with the engine's own tools.
  async function cleanUp() {
    const { sequelizeConn } = await import('../../lib/infrastructure/migration/conn');
    const { readCatalog } = await import('../../lib/infrastructure/migration/catalog');
    const { buildCopyPlan } = await import('../../lib/infrastructure/migration/plan');
    const { deleteOrgRows } = await import('../../lib/infrastructure/migration/copier');
    for (const conn of [sequelizeConn(dbm.sharedSequelize, 'shared'), sequelizeConn(dedicatedDb, 'dedicated')]) {
      const catalog = await readCatalog(conn);
      const plan = buildCopyPlan(catalog);
      const infos = plan.tenantTables.map((n) => catalog.tables.find((t) => t.name === n)!);
      await deleteOrgRows(conn, infos, ORG, true);
    }
    await dedicatedDb.query('DELETE FROM organizations WHERE id = :org', { replacements: { org: ORG } });
    // Cascades to the configuration, the migrations, their logs and the lock.
    await sharedRun('DELETE FROM organizations WHERE id = :org', { org: ORG });
  }

  beforeAll(async () => {
    // Before lib/db loads: the shared models and the control plane use the test database, routing on.
    process.env.DATABASE_URL = SHARED_URL;
    process.env.DEDICATED_DATABASES = 'on';
    const url = new URL(DEDICATED_URL);
    process.env.MX_FULL_FLOW_DEDICATED_PASSWORD = decodeURIComponent(url.password);
    dbm = await import('../../lib/db');
    ctx = await import('../../lib/tenant/context');
    store = await import('../../lib/infrastructure/migration/migrationStore');
    runner = await import('../../lib/infrastructure/migration/runner');
    const { EXPECTED_SCHEMA_VERSION } = await import('../../lib/infrastructure/schemaVersion');
    deps = { ...runner.defaultMigrationDeps, graceMs: 0 };
    dedicatedDb = new Sequelize(DEDICATED_URL, { logging: false, pool: { max: 2 } });

    await cleanUp();
    await sharedRun(`INSERT INTO organizations (id, slug, name, status) VALUES (:org, :slug, :slug, 'active')`, { org: ORG, slug: SLUG });
    const local = /^(127\.0\.0\.1|localhost|::1)$/i.test(url.hostname);
    // A Ready dedicated configuration: coordinates and a secret REFERENCE, never the password.
    await sharedRun(
      `INSERT INTO organization_database_configs
         (organization_id, mode, provider, host, port, database_name, username, secret_ref, tls_mode, allow_private_network, pool_max, status, version, schema_version)
       VALUES (:org, 'dedicated', 'nanta_managed', :host, :port, :db, :user, 'env:MX_FULL_FLOW_DEDICATED_PASSWORD', :tls, :private, 2, 'ready', 1, :schema)`,
      {
        org: ORG,
        host: url.hostname,
        port: Number(url.port || 5432),
        db: url.pathname.slice(1),
        user: decodeURIComponent(url.username),
        tls: local ? 'disable' : 'require',
        private: local,
        schema: EXPECTED_SCHEMA_VERSION
      }
    );
    // Load the routing snapshot before the first model call. resolveBundle is
    // synchronous and fails closed: with no snapshot it throws
    // RoutingNotReadyError rather than guessing, and the app awaits this in
    // its request path. The organization is still 'ready', not 'active', so
    // the loaded snapshot is empty and these writes go to the shared
    // database — which is what this setup wants.
    const { ensureRoutingSnapshot } = await import('../../lib/infrastructure/databaseRouter');
    await ensureRoutingSnapshot();

    // The organization's data, written as the app writes it: through the models, as that organization.
    await ctx.runAsOrg(ORG, async () => {
      await dbm.db.Lead.create({ name: 'Flow lead A', company: 'Flow Corp' });
      await dbm.db.Lead.create({ name: 'Flow lead B', company: 'Flow Corp' });
      await dbm.db.Department.create({ name: 'Flow department' });
    });
  });

  afterAll(async () => {
    if (!dbm) return;
    await cleanUp().catch(() => undefined);
    await Promise.all([dbm.sharedSequelize.close(), dedicatedDb?.close()]);
  });

  it('copies the organization to its dedicated database and verifies every table', async () => {
    const { id, done } = await runner.startMigration(ORG, 'flow-test', deps);
    firstId = id;
    await done;
    const m = (await store.findMigration(id))!;
    expect(m.error).toBeNull();
    expect(m).toMatchObject({ status: 'verified', step: 'awaiting_cutover' });
    expect(m.source_checksums).toEqual(m.target_checksums);
    // Every row of the organization, in every table (model hooks may have added some, e.g. audit rows).
    const total = Object.values(m.source_checksums!).reduce((n, c) => n + c.rows, 0);
    expect(Number(m.rows_copied)).toBe(total);
    expect(m.source_checksums).toMatchObject({ leads: { rows: 2 }, departments: { rows: 1 } });
    expect(m.plan!.tenantTables).toEqual(expect.arrayContaining(['leads', 'departments', 'users']));
    expect(await count('dedicated', 'leads')).toBe(2);
    expect(await count('dedicated', 'departments')).toBe(1);
    // The organization row it points at came along; the shared rows are untouched.
    expect(await dedicatedOne('SELECT slug FROM organizations WHERE id = :org', { org: ORG })).toEqual({ slug: SLUG });
    expect(await count('shared', 'leads')).toBe(2);
  });

  it('refuses the organization’s writes while it is being moved', async () => {
    expect(await store.writeLockOf(ORG)).toMatchObject({ kind: 'migrating', migration_id: firstId });
    const error = await ctx.runAsOrg(ORG, () => dbm.db.Lead.create({ name: 'Lost lead', company: 'Flow Corp' })).catch((e: unknown) => e);
    expect((error as { status?: number }).status).toBe(423);
    expect(await count('shared', 'leads')).toBe(2);
  });

  it('cuts over: the organization is served from its dedicated database, and the shared copy is read-only', async () => {
    await runner.cutOver(firstId, 'flow-test', deps);
    expect(await sharedOne('SELECT status, version FROM organization_database_configs WHERE organization_id = :org', { org: ORG })).toEqual({ status: 'active', version: 2 });
    expect(await store.writeLockOf(ORG)).toMatchObject({ kind: 'source_retained', migration_id: firstId });

    // Reads through the app's models come from the dedicated database: a row changed only there is what they see.
    await dedicatedDb.query(`UPDATE leads SET company = 'Only in dedicated' WHERE organization_id = :org AND name = 'Flow lead A'`, { replacements: { org: ORG } });
    const companies = await ctx.runAsOrg(ORG, async () => (await dbm.db.Lead.findAll({ order: [['name', 'ASC']] })).map((l) => l.get('company')));
    expect(companies).toEqual(['Only in dedicated', 'Flow Corp']);

    // Writes through the models go there too.
    await ctx.runAsOrg(ORG, () => dbm.db.Lead.create({ name: 'Flow lead C', company: 'Flow Corp' }));
    expect(await leadNames('dedicated')).toEqual(['Flow lead A', 'Flow lead B', 'Flow lead C']);
    expect(await leadNames('shared')).toEqual(['Flow lead A', 'Flow lead B']);

    // A write to the retained shared rows, as the organization, is refused.
    const error = await ctx
      .runAsOrg(ORG, () => dbm.sharedSequelize.query(`UPDATE leads SET company = 'should not' WHERE organization_id = :org`, { replacements: { org: ORG } }))
      .catch((e: unknown) => e);
    expect((error as { status?: number }).status).toBe(423);
  });

  it('rolls back: what changed in the dedicated database comes home, verified, and the dedicated copy is removed', async () => {
    const { done } = await runner.startRollback(firstId, 'flow-test', deps);
    await done;
    const m = (await store.findMigration(firstId))!;
    expect(m.error).toBeNull();
    expect(m).toMatchObject({ status: 'rolled_back', step: 'done' });
    expect(m.finished_at).not.toBeNull();

    expect(await leadNames('shared')).toEqual(['Flow lead A', 'Flow lead B', 'Flow lead C']);
    expect(await sharedOne(`SELECT company FROM leads WHERE organization_id = :org AND name = 'Flow lead A'`, { org: ORG })).toEqual({ company: 'Only in dedicated' });
    expect(await count('shared', 'departments')).toBe(1);
    expect(await count('dedicated', 'leads')).toBe(0);
    expect(await count('dedicated', 'departments')).toBe(0);

    expect(await sharedOne('SELECT status, version FROM organization_database_configs WHERE organization_id = :org', { org: ORG })).toEqual({ status: 'ready', version: 3 });
    expect(await store.writeLockOf(ORG)).toBeNull();
    // Served from the shared database again, and writable.
    await ctx.runAsOrg(ORG, () => dbm.db.Lead.create({ name: 'Flow lead D', company: 'Flow Corp' }));
    expect(await leadNames('shared')).toEqual(['Flow lead A', 'Flow lead B', 'Flow lead C', 'Flow lead D']);
    const logs = (await store.listMigrationLogs(firstId)).map((l) => l.message).join('\n');
    expect(logs).toMatch(/Bringing NANTA's copy up to date/);
    expect(logs).toMatch(/Shared rows verified against the dedicated database/);
  });

  it('a second move can start, and aborting it removes its copy and unlocks', async () => {
    // The configuration's version moved with the rollback; Ready again.
    const { id, done } = await runner.startMigration(ORG, 'flow-test', deps);
    await done;
    expect((await store.findMigration(id))!).toMatchObject({ status: 'verified' });
    expect(await count('dedicated', 'leads')).toBe(4);

    await runner.abortMigration(id, 'flow-test', deps);
    expect((await store.findMigration(id))!).toMatchObject({ status: 'aborted', step: 'done' });
    expect(await count('dedicated', 'leads')).toBe(0);
    expect(await store.writeLockOf(ORG)).toBeNull();
    expect(await count('shared', 'leads')).toBe(4);
    expect(await store.openMigration(ORG)).toBeNull();
  });
});
