import { randomUUID } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

// The menu's badge numbers must never include another organization's rows.
// Adds a second organization whose leads, demos, challans, trips and marketing
// requests all name a person of the FIRST one, so nothing but the organization
// filter keeps them out of that person's badges. Removes everything it added.
// Opt-in, same rules as menuBadges.db.test.ts: TEST_DATABASE_URL must name a
// migrated, disposable database with "test" in its name.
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
if (refused && TEST_URL) throw new Error(`Refusing to run the two-organization menu suite: ${refused}.`);

vi.mock('../../lib/tenant/requestOrg', () => ({ requestOrgId: async () => null, userOrganizationId: async () => null }));

describe.skipIf(Boolean(refused))('menu badges with two organizations', () => {
  let sequelize: typeof import('../../lib/db').sequelize;
  let runAsOrg: typeof import('../../lib/tenant/context').runAsOrg;
  let badges: typeof import('../../lib/menuBadges');
  const orgB = randomUUID();
  let orgA = '';
  let person = { id: '', username: '' };
  let before: unknown;
  // The second organization's own Super Admin, who sees everything in it.
  const boss = { id: randomUUID(), username: `qa-two.boss-${orgB.slice(0, 8)}` };

  const allBadges = async () => ({
    leads: await badges.countLeadBadges({ userId: person.id, username: person.username }),
    marketing: [await badges.countMarketingBadge({ userId: person.id }, false), await badges.countMarketingBadge({ userId: person.id }, true)],
    demos: [await badges.countDemoBadges({ userId: person.id }, []), await badges.countDemoBadges({ userId: person.id }, null)],
    challans: await badges.countChallanBadge({ username: person.username }),
    trips: [await badges.countTrips({ userId: person.id }, []), await badges.countTrips({ userId: person.id }, null)].map((list) =>
      list.map((t) => `${t.status} ${t.created_by} ${t.n}`).sort()
    )
  });
  const add = (table: string, row: Record<string, unknown>) => {
    const full = { id: randomUUID(), organization_id: orgB, created_by: person.id, created_at: '2026-01-05T00:00:00Z', updated_at: '2026-01-05T00:00:00Z', ...row };
    const cols = Object.keys(full);
    return sequelize.query(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((c) => `:${c}`).join(', ')})`, { replacements: full });
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    process.env.TENANT_SCOPING = 'enforce';
    ({ sequelize } = await import('../../lib/db'));
    ({ runAsOrg } = await import('../../lib/tenant/context'));
    badges = await import('../../lib/menuBadges');
    [person] = (await sequelize.query(
      `SELECT u.id, u.username, u.organization_id AS org FROM users u JOIN roles r ON r.id = u."roleId"
       WHERE u.status = 'active' AND u."deletedAt" IS NULL AND r.key = 'superadmin' ORDER BY u.username LIMIT 1`
    ))[0] as { id: string; username: string; org: string }[];
    orgA = (person as unknown as { org: string }).org;
    before = await runAsOrg(orgA, allBadges);

    await sequelize.query(`INSERT INTO organizations (id, slug, name, status, created_at, updated_at) VALUES (:orgB, :slug, 'QA_TEST second organization', 'active', now(), now())`, {
      replacements: { orgB, slug: `qa-two-${orgB.slice(0, 8)}` }
    });
    const role = randomUUID();
    await sequelize.query(
      `INSERT INTO roles SELECT (jsonb_populate_record(NULL::roles, to_jsonb(r) || jsonb_build_object('id', :role::text, 'organization_id', :orgB::text))).*
       FROM roles r WHERE organization_id = :orgA AND key = 'superadmin'`,
      { replacements: { role, orgB, orgA } }
    );
    await sequelize.query(
      `INSERT INTO users (id, organization_id, username, "passwordHash", name, "roleId", status, "createdAt", "updatedAt")
       VALUES (:id, :orgB, :username, 'QA_TEST no login', 'QA_TEST', :role, 'active', now(), now())`,
      { replacements: { ...boss, orgB, role } }
    );
    // Two that count for each badge, all naming the first organization's person.
    for (let i = 0; i < 2; i++) {
      await add('leads', { name: 'QA_TEST', assigned_to_id: person.id, assigned_at: '2026-01-05T00:00:00Z' });
      await add('leads', { name: 'QA_TEST' });
      await add('marketing_requests', { title: 'QA_TEST', status: 'submitted', needed_by_date: '2026-01-10', assigned_to_id: person.id });
      await add('travel_schedule', { status: 'changes_requested' });
      await add('demo_schedule', { status: 'pending_manager', assigned_technical_person_id: person.id });
      await add('demo_schedule', { status: 'pending_backoffice', assigned_technical_person_id: person.id });
      const demo = randomUUID();
      await add('demo_schedule', { id: demo, status: 'demo_completed' });
      await add('delivery_challans', { dc_number: `QA-${demo.slice(0, 8)}`, status: 'dispatched', demo_id: demo });
    }
    // Dispatched for a finished demo of the OTHER organization: not this one's to check in.
    const [done] = (await sequelize.query(`SELECT id FROM demo_schedule WHERE organization_id = :orgA AND status = 'demo_completed' AND deleted_at IS NULL LIMIT 1`, { replacements: { orgA } }))[0] as { id: string }[];
    expect(done, 'the test database needs one finished demo').toBeTruthy();
    await add('delivery_challans', { dc_number: 'QA-CROSS', status: 'dispatched', demo_id: done.id });
  }, 60_000);

  afterAll(async () => {
    if (!sequelize) return;
    // Everything of the second organization, whatever opening it created
    // (default departments and roles). Repeated because rows point at each other.
    const tables = (await sequelize.query(
      `SELECT c.table_name AS name FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name)
       WHERE c.table_schema = 'public' AND c.column_name = 'organization_id' AND t.table_type = 'BASE TABLE'`
    ))[0] as { name: string }[];
    let left = tables.map((t) => t.name);
    for (let pass = 0; left.length && pass < 6; pass++) {
      const blocked: string[] = [];
      for (const t of left) await sequelize.query(`DELETE FROM "${t}" WHERE organization_id = :orgB`, { replacements: { orgB } }).catch(() => blocked.push(t));
      left = blocked;
    }
    await sequelize.query('DELETE FROM organizations WHERE id = :orgB', { replacements: { orgB } });
    await sequelize.close();
  });

  for (const mode of ['enforce', 'observe']) {
    it(`${mode}: the first organization's numbers do not change`, async () => {
      process.env.TENANT_SCOPING = mode;
      expect(await runAsOrg(orgA, allBadges)).toEqual(before);
    });

    it(`${mode}: the second organization counts exactly its own rows`, async () => {
      process.env.TENANT_SCOPING = mode;
      const own = await runAsOrg(orgB, async () => ({
        leads: await badges.countLeadBadges({ userId: boss.id, username: boss.username }),
        marketing: await badges.countMarketingBadge({ userId: boss.id }, true),
        demos: await badges.countDemoBadges({ userId: boss.id }, null),
        challans: await badges.countChallanBadge({ username: boss.username }),
        trips: await badges.countTrips({ userId: boss.id }, null)
      }));
      expect(own).toEqual({
        leads: { unattended: 0, unassigned: 2 },
        // Each request is both waiting for review and late.
        marketing: 4,
        demos: { approvals: 2, pendingDc: 2 },
        challans: 2,
        trips: [{ status: 'changes_requested', created_by: person.id, n: 2 }]
      });
    });
  }

  it('enforce: counting without an organization is refused, not unfiltered', async () => {
    process.env.TENANT_SCOPING = 'enforce';
    await expect(badges.countDemoBadges({ userId: person.id }, null)).rejects.toThrow(/Tenant scope missing/);
  });
});
