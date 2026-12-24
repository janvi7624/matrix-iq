import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Two organizations against a REAL Postgres (docs/enterprise-saas-audit.md,
// Phase 0). Every other tenancy test checks hooks or source text without a
// database; this one proves rows really stay inside their organization.
//
// Opt-in, and never against the app's own database:
//   1. Create an empty Postgres database whose name contains "test".
//   2. Migrate it (PowerShell, from F:\matrix-iq):
//        $env:DATABASE_URL = '<test url>'; npx sequelize-cli db:migrate
//   3. $env:TEST_DATABASE_URL = '<test url>'; npx vitest run tests/unit/tenantIsolation.db.test.ts
// Without TEST_DATABASE_URL the suite is skipped.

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
  // tests/setup/noLiveDatabase.ts keeps the application's URL (if the shell set one) here.
  const app = process.env.UNIT_TEST_APP_DATABASE_URL || process.env.DATABASE_URL;
  if (app) {
    try {
      const a = new URL(app);
      if (a.hostname === test.hostname && a.port === test.port && a.pathname === test.pathname) return 'TEST_DATABASE_URL points at the same database as DATABASE_URL';
    } catch {
      /* the app URL is unparsable; it cannot be the same database */
    }
  }
  return null;
}

const refused = refusal();
if (refused && TEST_URL) throw new Error(`Refusing to run the database isolation suite: ${refused}.`);

const ORG_A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const ORG_B = 'bbbbbbbb-0000-4000-8000-00000000000b';

type Db = typeof import('../../lib/db');
type Ctx = typeof import('../../lib/tenant/context');
type Scoping = typeof import('../../lib/tenant/scoping');

describe.skipIf(Boolean(refused))('tenant isolation against a real database', () => {
  let dbm: Db;
  let ctx: Ctx;
  let scoping: Scoping;
  let leadA = '';

  beforeAll(async () => {
    // Before lib/db loads: the models connect to the test database, enforced.
    process.env.DATABASE_URL = TEST_URL;
    process.env.TENANT_SCOPING = 'enforce';
    dbm = await import('../../lib/db');
    ctx = await import('../../lib/tenant/context');
    scoping = await import('../../lib/tenant/scoping');

    await ctx.runUnscoped(async () => {
      for (const [id, slug] of [[ORG_A, 'iso-test-a'], [ORG_B, 'iso-test-b']]) {
        await dbm.sequelize.query(
          `INSERT INTO organizations (id, slug, name, status) VALUES (:id, :slug, :slug, 'active') ON CONFLICT (id) DO NOTHING`,
          { replacements: { id, slug } }
        );
      }
    });
    const lead = await ctx.runAsOrg(ORG_A, () => dbm.db.Lead.create({ name: 'Org A secret lead', company: 'A Corp' }));
    leadA = lead.get('id') as string;
    await ctx.runAsOrg(ORG_B, () => dbm.db.Lead.create({ name: 'Org B lead', company: 'B Corp' }));
  });

  afterAll(async () => {
    if (!dbm) return;
    await ctx.runUnscoped(async () => {
      await dbm.sequelize.query('DELETE FROM leads WHERE organization_id IN (:ids)', { replacements: { ids: [ORG_A, ORG_B] } });
      await dbm.sequelize.query('DELETE FROM departments WHERE organization_id IN (:ids)', { replacements: { ids: [ORG_A, ORG_B] } });
      await dbm.sequelize.query('DELETE FROM organizations WHERE id IN (:ids)', { replacements: { ids: [ORG_A, ORG_B] } });
    });
    await dbm.sequelize.close();
  });

  it('stamps new rows with the creating organization', async () => {
    const [row] = (await ctx.runUnscoped(() =>
      dbm.sequelize.query('SELECT organization_id FROM leads WHERE id = :id', { replacements: { id: leadA }, type: 'SELECT' })
    )) as { organization_id: string }[];
    expect(row.organization_id).toBe(ORG_A);
  });

  it('org B cannot find org A rows, by list or by primary key', async () => {
    const names = await ctx.runAsOrg(ORG_B, async () => (await dbm.db.Lead.findAll()).map((l) => l.get('name')));
    expect(names).toEqual(['Org B lead']);
    expect(await ctx.runAsOrg(ORG_B, () => dbm.db.Lead.findByPk(leadA))).toBeNull();
    expect(await ctx.runAsOrg(ORG_B, () => dbm.db.Lead.count())).toBe(1);
  });

  it('org B cannot update or delete org A rows by id', async () => {
    const [updated] = (await ctx.runAsOrg(ORG_B, () => dbm.db.Lead.update({ name: 'hijacked' }, { where: { id: leadA } }))) as [number];
    expect(updated).toBe(0);
    const destroyed = await ctx.runAsOrg(ORG_B, () => dbm.db.Lead.destroy({ where: { id: leadA } }));
    expect(destroyed).toBe(0);
    const still = await ctx.runAsOrg(ORG_A, () => dbm.db.Lead.findByPk(leadA));
    expect(still?.get('name')).toBe('Org A secret lead');
  });

  it('per-organization unique keys: both organizations may use the same department name', async () => {
    await ctx.runAsOrg(ORG_A, () => dbm.db.Department.create({ name: 'Isolation Dept' }));
    await expect(ctx.runAsOrg(ORG_B, () => dbm.db.Department.create({ name: 'Isolation Dept' }))).resolves.toBeTruthy();
  });

  it('a tenant query with no organization fails closed in enforce mode', async () => {
    await expect(dbm.db.Lead.findAll()).rejects.toThrow(/Tenant scope missing/);
  });

  it('raw SQL through sqlOrgId only sees its own organization', async () => {
    const rows = await ctx.runAsOrg(ORG_B, async () => {
      const orgId = await scoping.sqlOrgId('isolation test');
      return dbm.sequelize.query('SELECT name FROM leads WHERE organization_id = :orgId AND deleted_at IS NULL', { replacements: { orgId }, type: 'SELECT' });
    });
    expect(rows).toEqual([{ name: 'Org B lead' }]);
  });
});
