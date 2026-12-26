import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

// Chat SQL in a REAL Postgres: cost ledger, run lock, retention trigger.
// Opt-in, same rules as rateLimits.db.test.ts: TEST_DATABASE_URL must name a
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
if (refused && TEST_URL) throw new Error(`Refusing to run the chat database suite: ${refused}.`);

vi.mock('../../lib/tenant/requestOrg', () => ({ requestOrgId: async () => null }));

describe.skipIf(Boolean(refused))('chat SQL against a real database', () => {
  const DAY = '1999-01-01';
  let orgId = '';
  let userId = '';
  let m: {
    sequelize: typeof import('../../lib/db').sequelize;
    db: typeof import('../../lib/db').db;
    runAsOrg: typeof import('../../lib/tenant/context').runAsOrg;
    Ledger: typeof import('../../lib/chat/costLedgerDb').DbCostLedger;
    lock: typeof import('../../lib/chat/runLock');
  };
  const rows = async (sql: string, replacements: Record<string, unknown> = {}) =>
    (await m.sequelize.query(sql, { replacements }))[0] as Record<string, unknown>[];
  const usage = async () => (await rows(`SELECT spent_usd::float s, reserved_usd::float r, refusals FROM chat_usage_daily WHERE organization_id = :orgId AND day = :day AND mode = 'user'`, { orgId, day: DAY }))[0];
  const cleanup = async () => {
    await rows(`DELETE FROM chat_cost_reservations WHERE organization_id = :orgId AND day = :day`, { orgId, day: DAY });
    await rows(`DELETE FROM chat_usage_daily WHERE organization_id = :orgId AND day = :day`, { orgId, day: DAY });
    await rows(`DELETE FROM chat_conversations WHERE organization_id = :orgId AND title LIKE 'QA\\_TEST\\_%'`, { orgId });
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    process.env.TENANT_SCOPING = 'enforce';
    const { sequelize, db } = await import('../../lib/db');
    const { runAsOrg } = await import('../../lib/tenant/context');
    const { DbCostLedger } = await import('../../lib/chat/costLedgerDb');
    m = { sequelize, db, runAsOrg, Ledger: DbCostLedger, lock: await import('../../lib/chat/runLock') };
    const [org] = await rows(`INSERT INTO organizations (name, slug) VALUES ('QA_TEST_chat', 'qa-test-chat-' || floor(extract(epoch from clock_timestamp()) * 1000)::bigint) RETURNING id`);
    orgId = org.id as string;
    const [role] = await rows('SELECT id FROM roles LIMIT 1');
    const roleId = role?.id ?? (await rows(`INSERT INTO roles (id, key, "createdAt", "updatedAt") VALUES (gen_random_uuid(), 'QA_TEST_role', now(), now()) RETURNING id`))[0].id;
    const [u] = await rows(
      `INSERT INTO users (id, username, "passwordHash", "roleId", organization_id, "createdAt", "updatedAt")
       VALUES (gen_random_uuid(), 'qa_test_' || :orgId, 'x', :roleId, :orgId, now(), now()) RETURNING id`,
      { orgId, roleId }
    );
    userId = u.id as string;
    await cleanup();
  }, 60_000);

  afterAll(async () => {
    if (orgId) await cleanup();
    await m?.sequelize.close();
  });

  it('ten parallel reservations: only those under the cap succeed; settle works once', async () => {
    await m.runAsOrg(orgId, async () => {
      const ledger = new m.Ledger();
      const ids = await Promise.all(Array.from({ length: 10 }, () => ledger.reserve(`${DAY}:user`, 0.3, 1)));
      const ok = ids.filter((x): x is string => !!x);
      expect(ok).toHaveLength(3);
      expect(await usage()).toMatchObject({ s: 0, refusals: 7 });
      await Promise.all([ledger.settle(ok[0], 0.1), ledger.settle(ok[0], 0.1), ledger.settle(ok[0], 0.1)]);
      const u = await usage();
      expect(u.s).toBeCloseTo(0.1);
      expect(u.r).toBeCloseTo(0.6);
    });
  }, 60_000);

  it('run lock: one holder; an expired run cannot release a newer one; expiry slides on a new message', async () => {
    await m.runAsOrg(orgId, async () => {
      const conv = await m.db.ChatConversation.create({ mode: 'user', user_id: userId, title: 'QA_TEST_lock', expires_at: new Date(Date.now() + 1000) } as never);
      const id = conv.get('id') as string;
      expect(conv.get('organization_id')).toBe(orgId);
      const both = await Promise.all([m.lock.acquireRunLock(id), m.lock.acquireRunLock(id)]);
      const first = both.find(Boolean) as string;
      expect(both.filter(Boolean)).toHaveLength(1);
      await m.db.ChatConversation.update({ active_run_until: new Date(Date.now() - 1000) } as never, { where: { id } as never });
      const second = await m.lock.acquireRunLock(id);
      expect(second).toBeTruthy();
      expect(await m.lock.releaseRunLock(id, first)).toBe(false);
      expect(await m.lock.releaseRunLock(id, second as string)).toBe(true);

      await m.db.ChatMessage.create({ conversation_id: id, role: 'user', content: 'QA_TEST_' } as never);
      await conv.reload();
      const days = ((conv.get('expires_at') as Date).getTime() - Date.now()) / 86400_000;
      expect(days).toBeGreaterThan(89);
      await expect(m.db.ChatMessage.create({ conversation_id: id, role: 'user', content: 'x'.repeat(2001) } as never)).rejects.toThrow();
    });
  }, 60_000);

  it('leads tools run as real SQL: own leads only, IST date filter, follow-up sheet', async () => {
    const { searchLeads, getLead, leadStats } = await import('../../lib/chat/user/tools/leads');
    const { getMyFollowUps } = await import('../../lib/chat/user/tools/followUps');
    vi.spyOn(await import('../../lib/moduleConfigStore'), 'isModuleAccessAllowed').mockResolvedValue(true);
    await m.runAsOrg(orgId, async () => {
      const username = `qa_test_${orgId}`;
      const mk = async (name: string, createdAt: string, owner: string | null) => {
        const [r] = await rows(
          `INSERT INTO leads (id, name, organization_id, created_by, assigned_to_id, created_at, updated_at) VALUES (gen_random_uuid(), :name, :orgId, :owner, :owner, :createdAt, now()) RETURNING id`,
          { name, orgId, owner, createdAt }
        );
        return r.id as string;
      };
      try {
        const before = await mk('QA_TEST_before', '2026-11-30T18:29:59Z', userId);
        const first = await mk('QA_TEST_first', '2026-11-30T18:30:00Z', userId);
        const other = await mk('QA_TEST_other', '2026-12-01T06:00:00Z', null);
        const viewer = { userId, username, name: 'QA', roleKey: 'QA_TEST_role', isPrivileged: false, viewAllDepartments: false, departmentId: '', departmentName: 'Sales', orgId };
        const ctx = { viewer, today: '2026-12-26', asOf: 'now' };
        const all = await searchLeads.run(ctx, { limit: 10 });
        expect(all.refs.map((r) => r.id)).toEqual([first, before]);
        const dec = await searchLeads.run(ctx, { limit: 10, createdFrom: '2026-12-01', createdTo: '2026-12-01' });
        expect(dec.refs.map((r) => r.id)).toEqual([first]);
        expect((await searchLeads.run(ctx, { limit: 10, status: 'to_call' })).data.total).toBe(2);
        expect((await getLead.run(ctx, { leadId: first })).refs).toHaveLength(1);
        expect((await getLead.run(ctx, { leadId: other })).data.notFound).toBe(true);
        expect((await leadStats.run(ctx, {})).data.total).toBe(2);
        expect((await getMyFollowUps.run(ctx, { limit: 5 })).data).toMatchObject({ total: 2, leadsNeverCalled: { total: 2 } });
      } finally {
        await rows(`DELETE FROM leads WHERE organization_id = :orgId AND name LIKE 'QA\\_TEST\\_%'`, { orgId });
      }
    });
  }, 60_000);
});
