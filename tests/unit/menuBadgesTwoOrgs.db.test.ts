import { randomUUID } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

// The menu's badge numbers must never include another organization's rows.
// Adds two organizations. The second one's leads, demos, challans, trips and
// marketing requests all name the FIRST one's Super Admin, so nothing but the
// organization filter keeps them out of that person's badges. Needs no existing
// data (CI's database is empty) and removes everything it added.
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
  let listRoles: typeof import('../../lib/roleStore').listRoles;
  const orgA = randomUUID();
  const orgB = randomUUID();
  // Each organization's own Super Admin, who sees everything in it.
  const person = { id: randomUUID(), username: `qa-one.boss-${orgA.slice(0, 8)}` };
  const boss = { id: randomUUID(), username: `qa-two.boss-${orgB.slice(0, 8)}` };
  let before: unknown;

  const allBadges = async () => ({
    leads: await badges.countLeadBadges({ userId: person.id, username: person.username }),
    marketing: [await badges.countMarketingBadge({ userId: person.id }, false), await badges.countMarketingBadge({ userId: person.id }, true)],
    demos: [await badges.countDemoBadges({ userId: person.id }, []), await badges.countDemoBadges({ userId: person.id }, null)],
    challans: await badges.countChallanBadge({ username: person.username }),
    trips: [await badges.countTrips({ userId: person.id }, []), await badges.countTrips({ userId: person.id }, null)].map((list) =>
      list.map((t) => `${t.status} ${t.created_by} ${t.n}`).sort()
    )
  });
  const add = (org: string, table: string, row: Record<string, unknown>) => {
    const full = { id: randomUUID(), organization_id: org, created_by: person.id, created_at: '2026-01-05T00:00:00Z', updated_at: '2026-01-05T00:00:00Z', ...row };
    const cols = Object.keys(full);
    return sequelize.query(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((c) => `:${c}`).join(', ')})`, { replacements: full });
  };
  const addOrganization = async (org: string, admin: { id: string; username: string }) => {
    await sequelize.query(`INSERT INTO organizations (id, slug, name, status, created_at, updated_at) VALUES (:org, :slug, 'QA_TEST organization', 'active', now(), now())`, {
      replacements: { org, slug: `qa-${org.slice(0, 8)}` }
    });
    const role = (await runAsOrg(org, listRoles)).find((r) => r.key === 'superadmin')!.id;
    await sequelize.query(
      `INSERT INTO users (id, organization_id, username, "passwordHash", name, "roleId", status, "createdAt", "updatedAt")
       VALUES (:id, :org, :username, 'QA_TEST no login', 'QA_TEST', :role, 'active', now(), now())`,
      { replacements: { ...admin, org, role } }
    );
  };
  /** `n` rows that count for each badge, all naming the first organization's person. */
  const addRows = async (org: string, n: number) => {
    let demo = '';
    for (let i = 0; i < n; i++) {
      await add(org, 'leads', { name: 'QA_TEST', assigned_to_id: person.id, assigned_at: '2026-01-05T00:00:00Z' });
      await add(org, 'leads', { name: 'QA_TEST' });
      await add(org, 'marketing_requests', { title: 'QA_TEST', status: 'submitted', needed_by_date: '2026-01-10', assigned_to_id: person.id });
      await add(org, 'travel_schedule', { status: 'changes_requested' });
      await add(org, 'demo_schedule', { status: 'pending_manager', assigned_technical_person_id: person.id });
      await add(org, 'demo_schedule', { status: 'pending_backoffice', assigned_technical_person_id: person.id });
      demo = randomUUID();
      await add(org, 'demo_schedule', { id: demo, status: 'demo_completed' });
      await add(org, 'delivery_challans', { dc_number: `QA-${demo.slice(0, 8)}`, status: 'dispatched', demo_id: demo });
    }
    return demo;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    process.env.TENANT_SCOPING = 'enforce';
    ({ sequelize } = await import('../../lib/db'));
    ({ runAsOrg } = await import('../../lib/tenant/context'));
    badges = await import('../../lib/menuBadges');
    ({ listRoles } = await import('../../lib/roleStore'));

    await addOrganization(orgA, person);
    const finishedInA = await addRows(orgA, 3);
    before = await runAsOrg(orgA, allBadges);
    await addOrganization(orgB, boss);
    await addRows(orgB, 2);
    // Dispatched for a finished demo of the OTHER organization: not this one's to check in.
    await add(orgB, 'delivery_challans', { dc_number: 'QA-CROSS', status: 'dispatched', demo_id: finishedInA });
  }, 60_000);

  afterAll(async () => {
    if (!sequelize) return;
    // Everything of both organizations, whatever opening them created
    // (default departments and roles). Repeated because rows point at each other.
    const tables = (await sequelize.query(
      `SELECT c.table_name AS name FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name)
       WHERE c.table_schema = 'public' AND c.column_name = 'organization_id' AND t.table_type = 'BASE TABLE'`
    ))[0] as { name: string }[];
    let left = tables.map((t) => t.name);
    for (let pass = 0; left.length && pass < 6; pass++) {
      const blocked: string[] = [];
      for (const t of left) await sequelize.query(`DELETE FROM "${t}" WHERE organization_id IN (:orgs)`, { replacements: { orgs: [orgA, orgB] } }).catch(() => blocked.push(t));
      left = blocked;
    }
    await sequelize.query('DELETE FROM organizations WHERE id IN (:orgs)', { replacements: { orgs: [orgA, orgB] } });
    await sequelize.close();
  });

  it('the first organization has something to count', () => {
    // Marketing: 3 late; a reviewer also counts the same 3 as waiting for review.
    expect(before).toMatchObject({ leads: { unattended: 3, unassigned: 3 }, marketing: [3, 6], challans: 3 });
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
