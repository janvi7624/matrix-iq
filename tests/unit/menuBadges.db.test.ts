import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

// The menu's badge numbers are counted in SQL (lib/menuBadges.ts). This holds
// them to the row-by-row rules they replaced: for every active person in the
// database, the old way (read the lists, apply the JavaScript rules) and the
// new way must give the same number. Read-only.
// Opt-in, same rules as chatDb.db.test.ts: TEST_DATABASE_URL must name a
// migrated, disposable database with "test" in its name, never the app's own.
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
if (refused && TEST_URL) throw new Error(`Refusing to run the menu badge suite: ${refused}.`);

vi.mock('../../lib/tenant/requestOrg', () => ({ requestOrgId: async () => null, userOrganizationId: async () => null }));

describe.skipIf(Boolean(refused))('menu badges: counted in SQL against counted row by row', () => {
  type Person = { id: string; username: string };
  let m: {
    sequelize: typeof import('../../lib/db').sequelize;
    runAsOrg: typeof import('../../lib/tenant/context').runAsOrg;
    badges: typeof import('../../lib/menuBadges');
    leads: typeof import('../../lib/leadStore').leadStore;
    marketing: typeof import('../../lib/marketingRequestStore').marketingRequestStore;
    demos: typeof import('../../lib/demoScheduleStore').demoScheduleStore;
    challans: typeof import('../../lib/deliveryChallanStore').deliveryChallanStore;
    trips: typeof import('../../lib/travelScheduleStore').travelScheduleStore;
    unattended: typeof import('../../lib/followUp').isLeadUnattended;
    band: typeof import('../../lib/marketingRequestReminder').marketingReminderBand;
    reports: typeof import('../../lib/reportingManagers').directReportIdsFor;
  };
  let orgId = '';
  let people: Person[] = [];
  const everyone = async (check: (p: Person) => Promise<void>) => {
    for (const p of people) await m.runAsOrg(orgId, () => check(p));
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    process.env.TENANT_SCOPING = 'enforce';
    const { sequelize } = await import('../../lib/db');
    m = {
      sequelize,
      runAsOrg: (await import('../../lib/tenant/context')).runAsOrg,
      badges: await import('../../lib/menuBadges'),
      leads: (await import('../../lib/leadStore')).leadStore,
      marketing: (await import('../../lib/marketingRequestStore')).marketingRequestStore,
      demos: (await import('../../lib/demoScheduleStore')).demoScheduleStore,
      challans: (await import('../../lib/deliveryChallanStore')).deliveryChallanStore,
      trips: (await import('../../lib/travelScheduleStore')).travelScheduleStore,
      unattended: (await import('../../lib/followUp')).isLeadUnattended,
      band: (await import('../../lib/marketingRequestReminder')).marketingReminderBand,
      reports: (await import('../../lib/reportingManagers')).directReportIdsFor
    };
    orgId = ((await sequelize.query('SELECT id FROM organizations ORDER BY id LIMIT 1'))[0] as { id: string }[])[0].id;
    people = (await sequelize.query(
      `SELECT id, username FROM users WHERE status = 'active' AND "deletedAt" IS NULL AND "partnerId" IS NULL AND organization_id = :orgId ORDER BY username`,
      { replacements: { orgId } }
    ))[0] as Person[];
  }, 60_000);
  afterAll(async () => {
    await m?.sequelize.close();
  });

  it('leads: own unattended, and unassigned', async () => {
    await everyone(async (p) => {
      const rows = await m.leads.list(p.username, false);
      expect({ who: p.username, ...(await m.badges.countLeadBadges({ userId: p.id, username: p.username })) }).toEqual({
        who: p.username,
        unattended: rows.filter((l) => l.assigned_to_id === p.id && m.unattended(l)).length,
        unassigned: rows.filter((l) => !l.assigned_to_id).length
      });
    });
  }, 120_000);

  it('marketing requests: waiting for review, due today, late', async () => {
    await everyone(async (p) => {
      for (const isReviewer of [false, true]) {
        const rows = await m.marketing.list(p.username, isReviewer);
        const waiting = isReviewer ? rows.filter((r) => r.status === 'submitted').length : 0;
        const due = rows.filter((r) => ['due_today', 'overdue'].includes(m.band(r))).length;
        expect([p.username, isReviewer, await m.badges.countMarketingBadge({ userId: p.id }, isReviewer)]).toEqual([p.username, isReviewer, waiting + due]);
      }
    });
  }, 120_000);

  it('demos, challans and trips', async () => {
    await everyone(async (p) => {
      const reportIds = await m.reports(p.id);
      const all = await m.demos.list(p.username, true);
      for (const seesAll of [false, true]) {
        const demos = seesAll ? all : await m.demos.list(p.username, false);
        expect([p.username, await m.badges.countDemoBadges({ userId: p.id }, seesAll ? null : reportIds)]).toEqual([
          p.username,
          {
            approvals: demos.filter((d) => d.status === 'pending_technical' || d.status === 'pending_manager').length,
            pendingDc: demos.filter((d) => d.status === 'pending_backoffice').length
          }
        ]);
        const trips: Record<string, number> = {};
        for (const t of await m.trips.list(p.username, seesAll)) trips[t.status] = (trips[t.status] ?? 0) + 1;
        const counted: Record<string, number> = {};
        for (const t of await m.badges.countTrips({ userId: p.id }, seesAll ? null : reportIds)) counted[t.status] = (counted[t.status] ?? 0) + t.n;
        expect([p.username, counted]).toEqual([p.username, trips]);
      }
      const over = new Set(all.filter((d) => d.status === 'demo_completed').map((d) => d.id));
      const challans = await m.challans.list(p.username);
      expect([p.username, await m.badges.countChallanBadge({ username: p.username })]).toEqual([
        p.username,
        challans.filter((d) => d.status === 'prepared' || (d.status === 'dispatched' && over.has(d.demo_id))).length
      ]);
    });
  }, 180_000);
});
