import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Sequelize } from 'sequelize';
import { sequelizeConn, type Conn } from '../../lib/infrastructure/migration/conn';
import { readCatalog } from '../../lib/infrastructure/migration/catalog';
import { buildCopyPlan, checksumMismatches, type Catalog, type TableInfo } from '../../lib/infrastructure/migration/plan';
import { checksumTables, copyReferences, copyTable, deleteOrgRows } from '../../lib/infrastructure/migration/copier';

// Phase 6 exit gate against a REAL PostgreSQL — opt-in (docs/enterprise-saas-audit.md §14):
// a seeded organization goes shared → dedicated → (changed) → back to shared,
// and every table's row count and checksum match at each step.
//
// Uses two throwaway schemas (mx_rt_shared, mx_rt_dedicated) in ONE database
// you name explicitly — they are dropped and recreated. Never the app database:
//
//   $env:TEST_MIGRATION_DATABASE_URL = 'postgres://postgres:postgres@localhost:5432/mx_scratch'
//   npx vitest run tests/unit/dbMigrationRoundTrip.db.test.ts
//
// Skipped without TEST_MIGRATION_DATABASE_URL, and refused if it equals DATABASE_URL.

const URL_TEXT = process.env.TEST_MIGRATION_DATABASE_URL || '';
// tests/setup/noLiveDatabase.ts keeps the application's URL (if the shell set one) here.
const SAME_AS_APP = !!URL_TEXT && (URL_TEXT === process.env.UNIT_TEST_APP_DATABASE_URL || URL_TEXT === process.env.DATABASE_URL);

const ORG = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

const SCHEMA = (s: string) => `
  CREATE TABLE organizations (id uuid PRIMARY KEY, name text NOT NULL);
  CREATE TABLE users (
    id uuid PRIMARY KEY, organization_id uuid NOT NULL REFERENCES organizations(id),
    email text NOT NULL, manager_id uuid REFERENCES users(id) ON DELETE SET NULL,
    salary numeric(14,4), joined_at timestamptz, born date, tags text[], prefs jsonb,
    photo bytea, score double precision, active boolean NOT NULL DEFAULT true,
    email_lower text GENERATED ALWAYS AS (lower(email)) STORED
  );
  CREATE TABLE festivals (id serial PRIMARY KEY, name text NOT NULL, created_by uuid REFERENCES users(id) ON DELETE SET NULL);
  CREATE TABLE leaves (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, organization_id uuid NOT NULL REFERENCES organizations(id),
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, days numeric(5,2), note text, period tstzrange
  );
  CREATE TABLE festival_campaigns (
    id serial PRIMARY KEY, organization_id uuid NOT NULL REFERENCES organizations(id),
    festival_id int NOT NULL REFERENCES festivals(id), message text
  );
  CREATE TABLE teams (id uuid PRIMARY KEY, organization_id uuid NOT NULL, lead_id uuid);
  CREATE TABLE members (id uuid PRIMARY KEY, organization_id uuid NOT NULL, team_id uuid REFERENCES teams(id));
  ALTER TABLE teams ADD CONSTRAINT teams_lead FOREIGN KEY (lead_id) REFERENCES members(id) DEFERRABLE INITIALLY DEFERRED;
  CREATE TABLE platform_invoices (id serial PRIMARY KEY, organization_id uuid, amount numeric);
  COMMENT ON SCHEMA ${s} IS 'matrixiq round-trip test — safe to drop';
`;

describe.skipIf(!URL_TEXT || SAME_AS_APP)('organization round trip between databases (real PostgreSQL)', () => {
  const open = (schema: string) =>
    new Sequelize(URL_TEXT, {
      logging: false,
      pool: { max: 2 },
      hooks: { afterConnect: async (c: unknown) => void (await (c as { query: (s: string) => Promise<unknown> }).query(`SET search_path TO ${schema}`)) }
    });
  // Opened in beforeAll: a skipped suite's body still runs at collection.
  let sharedDb: Sequelize;
  let dedicatedDb: Sequelize;
  let shared: Conn;
  let dedicated: Conn;
  let catalog: Catalog;
  let infos: TableInfo[];

  beforeAll(async () => {
    sharedDb = open('mx_rt_shared');
    dedicatedDb = open('mx_rt_dedicated');
    shared = sequelizeConn(sharedDb, 'shared');
    dedicated = sequelizeConn(dedicatedDb, 'dedicated');
    // Schema setup on its own connection, so no pooled connection keeps a different search_path.
    const admin = new Sequelize(URL_TEXT, { logging: false, pool: { max: 1 } });
    try {
      for (const s of ['mx_rt_shared', 'mx_rt_dedicated']) {
        await admin.query(`DROP SCHEMA IF EXISTS ${s} CASCADE; CREATE SCHEMA ${s}; SET search_path TO ${s}; ${SCHEMA(s)}`);
      }
    } finally {
      await admin.close();
    }
    await shared.exec(`
      INSERT INTO organizations VALUES ('${ORG}', 'Acme'), ('${OTHER}', 'Other');
      INSERT INTO users (id, organization_id, email, salary, joined_at, born, tags, prefs, photo, score) VALUES
        ('a0000000-0000-4000-8000-000000000001', '${ORG}', 'Boss@Acme.example', 123456.7891, '2024-02-29 23:59:59.123456+05:30', '1990-01-31',
         ARRAY['a','b "q"','ü'], '{"theme":"dark","n":[1,2.50,null]}', '\\x00ff10', 0.1),
        ('a0000000-0000-4000-8000-000000000002', '${ORG}', 'émile@acme.example', NULL, NULL, NULL, '{}', 'null', '\\x', 1e-300),
        ('b0000000-0000-4000-8000-000000000001', '${OTHER}', 'x@other.example', 1, now(), NULL, NULL, NULL, NULL, NULL);
      UPDATE users SET manager_id = 'a0000000-0000-4000-8000-000000000001' WHERE id = 'a0000000-0000-4000-8000-000000000002';
      INSERT INTO festivals (name, created_by) VALUES ('Diwali', 'b0000000-0000-4000-8000-000000000001'), ('Unused', NULL);
      INSERT INTO leaves (organization_id, user_id, days, note, period) VALUES
        ('${ORG}', 'a0000000-0000-4000-8000-000000000002', 1.50, E'line1\\nline2 \\u2603', '[2026-01-01,2026-01-03)'),
        ('${OTHER}', 'b0000000-0000-4000-8000-000000000001', 2, NULL, NULL);
      INSERT INTO festival_campaigns (organization_id, festival_id, message) VALUES ('${ORG}', 1, 'Happy Diwali');
      BEGIN;
      INSERT INTO teams VALUES ('c0000000-0000-4000-8000-000000000001', '${ORG}', 'd0000000-0000-4000-8000-000000000001');
      INSERT INTO members VALUES ('d0000000-0000-4000-8000-000000000001', '${ORG}', 'c0000000-0000-4000-8000-000000000001');
      COMMIT;
      INSERT INTO platform_invoices (organization_id, amount) VALUES ('${ORG}', 99);
    `);
    catalog = await readCatalog(shared);
  });

  afterAll(async () => {
    await sharedDb?.query('DROP SCHEMA IF EXISTS mx_rt_shared CASCADE; DROP SCHEMA IF EXISTS mx_rt_dedicated CASCADE').catch(() => undefined);
    await Promise.all([sharedDb?.close(), dedicatedDb?.close()]);
  });

  async function copy(from: Conn, to: Conn) {
    const plan = buildCopyPlan(catalog);
    const byName = new Map(catalog.tables.map((t) => [t.name, t]));
    for (const ref of plan.references) await copyReferences(from, to, ref, byName.get(ref.table)!, ORG);
    const cyclic = new Set(plan.cyclic);
    let rows = 0;
    for (const name of plan.tenantTables) rows += await copyTable(from, to, byName.get(name)!, ORG, cyclic.has(name));
    return rows;
  }

  it('plans the seeded schema', () => {
    const plan = buildCopyPlan(catalog);
    infos = plan.tenantTables.map((n) => catalog.tables.find((t) => t.name === n)!);
    expect(plan.controlPlane).toEqual(['platform_invoices']);
    expect(plan.tenantTables.indexOf('users')).toBeLessThan(plan.tenantTables.indexOf('leaves'));
    expect(plan.references.map((r) => r.table)).toEqual(['festivals', 'organizations']);
    expect(plan.inbound).toEqual(['festivals.created_by → users']);
    expect(plan.cyclic).toEqual(expect.arrayContaining(['members', 'teams', 'users']));
    expect(catalog.tables.find((t) => t.name === 'users')!.generated).toEqual(['email_lower']);
    expect(catalog.tables.find((t) => t.name === 'leaves')!.identityAlways).toBe(true);
  });

  it('copies to the dedicated database with matching checksums', async () => {
    expect(await copy(shared, dedicated)).toBe(6);
    const [s, d] = await Promise.all([checksumTables(shared, infos, ORG), checksumTables(dedicated, infos, ORG)]);
    expect(checksumMismatches(s, d)).toEqual([]);
    expect(s.users.rows).toBe(2);
    // Values survive byte for byte.
    const [u] = await dedicated.select<Record<string, unknown>>(
      `SELECT salary::text, joined_at::text AS joined, encode(photo, 'hex') AS photo, prefs::text, tags, email_lower FROM users WHERE email = 'Boss@Acme.example'`
    );
    expect(u).toMatchObject({ salary: '123456.7891', photo: '00ff10', email_lower: 'boss@acme.example', tags: ['a', 'b "q"', 'ü'] });
    // Other organizations and control-plane rows stay behind; referenced global rows come along, without their pointers into tenant data.
    expect(await dedicated.select(`SELECT 1 FROM users WHERE organization_id = '${OTHER}'`)).toEqual([]);
    expect(await dedicated.select('SELECT 1 FROM platform_invoices')).toEqual([]);
    expect(await dedicated.select('SELECT name, created_by FROM festivals')).toEqual([{ name: 'Diwali', created_by: null }]);
    // Sequences moved past the copied ids: a new row in the dedicated database doesn't collide.
    await dedicated.exec(`INSERT INTO leaves (organization_id, user_id, days) VALUES ('${ORG}', 'a0000000-0000-4000-8000-000000000001', 3)`);
  });

  it('copies changes back over the retained rows and verifies them', async () => {
    await dedicated.exec(`UPDATE users SET salary = 1 WHERE email = 'émile@acme.example'`);
    const now = await checksumTables(dedicated, infos, ORG);
    await deleteOrgRows(shared, infos, ORG, true);
    // The other organization's and global rows were not touched (no ON DELETE action fired).
    expect(await shared.select(`SELECT created_by FROM festivals WHERE name = 'Diwali'`)).toEqual([{ created_by: 'b0000000-0000-4000-8000-000000000001' }]);
    await copy(dedicated, shared);
    const back = await checksumTables(shared, infos, ORG);
    expect(checksumMismatches(now, back)).toEqual([]);
    expect(back.leaves.rows).toBe(2);
    expect(await shared.select(`SELECT COUNT(*)::int AS n FROM users WHERE organization_id = '${OTHER}'`)).toEqual([{ n: 1 }]);
    // The global row keeps its original creator in the shared database.
    expect(await shared.select(`SELECT created_by FROM festivals WHERE name = 'Diwali'`)).toEqual([{ created_by: 'b0000000-0000-4000-8000-000000000001' }]);
  });

  it('removes the organization from the dedicated database again', async () => {
    expect(await deleteOrgRows(dedicated, infos, ORG)).toBe(7);
    const left = await checksumTables(dedicated, infos, ORG);
    expect(Object.values(left).every((c) => c.rows === 0)).toBe(true);
  });
});
