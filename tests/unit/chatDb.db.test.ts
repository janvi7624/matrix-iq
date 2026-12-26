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

  it('usage totals for the admin screen: this organization, user mode, from the given day on', async () => {
    const { chatUsageSince } = await import('../../lib/chat/adminChatSettings');
    const other = (await rows(`SELECT id FROM organizations WHERE id <> :orgId LIMIT 1`, { orgId }))[0].id as string;
    const add = (org: string, day: string, mode: string, spent: number) =>
      rows(`INSERT INTO chat_usage_daily (organization_id, day, mode, spent_usd, messages, refusals) VALUES (:org, :day, :mode, :spent, 2, 1)`, { org, day, mode, spent });
    try {
      await add(orgId, '1998-01-01', 'user', 9);
      await add(orgId, '1998-01-02', 'user', 0.25);
      await add(orgId, '1998-01-03', 'user', 0.5);
      await add(orgId, '1998-01-03', 'public', 7);
      await add(other, '1998-01-03', 'user', 8);
      const got = await m.runAsOrg(orgId, () => chatUsageSince('1998-01-02'));
      expect(got.filter((d) => d.day < '1999')).toEqual([
        { day: '1998-01-03', calls: 2, refusals: 1, spentUsd: 0.5 },
        { day: '1998-01-02', calls: 2, refusals: 1, spentUsd: 0.25 }
      ]);
    } finally {
      await rows(`DELETE FROM chat_usage_daily WHERE organization_id IN (:orgs) AND day < '1999-01-01'`, { orgs: [orgId, other] });
    }
  }, 60_000);

  it('cleanup, through the cron route: every organization, even a suspended one; keeps what is not due', async () => {
    const { POST } = await import('../../app/api/cron/chat-cleanup/route');
    const { NextRequest } = await import('next/server');
    const call = (secret: string) => POST(new NextRequest('http://localhost/api/cron/chat-cleanup', { method: 'POST', headers: { authorization: `Bearer ${secret}` } }));
    vi.stubEnv('CHAT_CLEANUP_CRON_SECRET', 'qa-secret');
    const [other] = await rows(`INSERT INTO organizations (name, slug, status) VALUES ('QA_TEST_suspended', 'qa-test-susp-' || floor(extract(epoch from clock_timestamp()) * 1000)::bigint, 'suspended') RETURNING id`);
    const orgs = [orgId, other.id as string];
    try {
      for (const o of orgs) {
        const [gone] = await rows(`INSERT INTO chat_conversations (organization_id, mode, user_id, title, expires_at) VALUES (:o, 'user', :userId, 'QA_TEST_gone', now()) RETURNING id`, { o, userId });
        await rows(`INSERT INTO chat_messages (organization_id, conversation_id, role, content) VALUES (:o, :id, 'user', 'x')`, { o, id: gone.id });
        await rows(`UPDATE chat_conversations SET expires_at = now() - interval '1 minute' WHERE id = :id`, { id: gone.id });
        await rows(`INSERT INTO chat_conversations (organization_id, mode, user_id, title, expires_at) VALUES (:o, 'user', :userId, 'QA_TEST_kept', now() + interval '1 hour')`, { o, userId });
        for (const t of ['chat_usage_daily', 'chat_cost_reservations']) await rows(`DELETE FROM ${t} WHERE organization_id = :o AND day = :day`, { o, day: DAY });
        await rows(`INSERT INTO chat_usage_daily (organization_id, day, mode, spent_usd, reserved_usd) VALUES (:o, :day, 'user', 1, 0.75)`, { o, day: DAY });
        await rows(
          `INSERT INTO chat_cost_reservations (organization_id, day, mode, amount_usd, created_at, settled_at) VALUES
             (:o, :day, 'user', 0.5, now() - interval '6 minutes', NULL), (:o, :day, 'user', 0.25, now(), NULL),
             (:o, :day, 'user', 0.1, now() - interval '9 days', now() - interval '8 days'), (:o, :day, 'user', 0.1, now() - interval '9 days', now() - interval '6 days')`,
          { o, day: DAY }
        );
      }
      expect((await call('wrong')).status).toBe(401);
      expect((await rows(`SELECT 1 FROM chat_conversations WHERE title = 'QA_TEST_gone' AND organization_id IN (:orgs)`, { orgs })).length).toBe(2);
      for (let run = 0; run < 2; run++) {
        const res = await call('qa-secret');
        expect(res.status).toBe(200);
        const body = (await res.json()) as { organizations: { orgId: string; result: unknown }[] };
        for (const o of orgs) expect(body.organizations.find((r) => r.orgId === o)?.result).toEqual(run ? { expiredChats: 0, settledReservations: 0, deletedReservations: 0 } : { expiredChats: 1, settledReservations: 1, deletedReservations: 1 });
      }
      for (const o of orgs) {
        expect(await rows(`SELECT title FROM chat_conversations WHERE organization_id = :o AND title LIKE 'QA\\_TEST\\_%'`, { o })).toEqual([{ title: 'QA_TEST_kept' }]);
        expect(await rows(`SELECT count(*)::int n FROM chat_messages WHERE organization_id = :o`, { o })).toEqual([{ n: 0 }]);
        expect(await rows(`SELECT spent_usd::float s, reserved_usd::float r FROM chat_usage_daily WHERE organization_id = :o AND day = :day`, { o, day: DAY })).toEqual([{ s: 1.5, r: 0.25 }]);
        expect(await rows(`SELECT count(*)::int n FROM chat_cost_reservations WHERE organization_id = :o AND day = :day`, { o, day: DAY })).toEqual([{ n: 3 }]);
      }
    } finally {
      vi.unstubAllEnvs();
      for (const t of ['chat_cost_reservations', 'chat_usage_daily', 'chat_conversations']) await rows(`DELETE FROM ${t} WHERE organization_id IN (:orgs)`, { orgs });
      await rows('DELETE FROM organizations WHERE id = :id', { id: other.id });
    }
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

  it('task tools and saved record cards run as real SQL', async () => {
    const { getMyPendingTasks, listTeamTasks, listTmsTasks } = await import('../../lib/chat/user/tools/tasks');
    const { resolveRecords } = await import('../../lib/chat/user/records');
    vi.spyOn(await import('../../lib/moduleConfigStore'), 'isModuleAccessAllowed').mockResolvedValue(true);
    await m.runAsOrg(orgId, async () => {
      const [dept] = await rows(`INSERT INTO departments (id, name, organization_id, "createdAt", "updatedAt") VALUES (gen_random_uuid(), 'QA_TEST_' || :orgId, :orgId, now(), now()) RETURNING id`, { orgId });
      const of = async (sql: string) => (await rows(sql, { orgId, userId, dept: dept.id }))[0].id as string;
      const project = await of(`INSERT INTO tms_projects (id, name, department_id, organization_id, created_at, updated_at) VALUES (gen_random_uuid(), 'QA_TEST_p', :dept, :orgId, now(), now()) RETURNING id`);
      try {
        const team = await of(`INSERT INTO general_tasks (id, source_module, title, department_id, assignee_id, deadline, organization_id, created_at, updated_at) VALUES (gen_random_uuid(), 'team', 'QA_TEST_team', :dept, :userId, '2026-12-26', :orgId, now(), now()) RETURNING id`);
        const tms = await of(`INSERT INTO tms_tasks (id, project_id, name, assignee_id, department_id, organization_id, created_at, updated_at) VALUES (gen_random_uuid(), '${project}', 'QA_TEST_tms', :userId, :dept, :orgId, now(), now()) RETURNING id`);
        const viewer = { userId, username: `qa_test_${orgId}`, name: 'QA', roleKey: 'QA_TEST_role', isPrivileged: false, viewAllDepartments: false, departmentId: '', departmentName: 'AV', orgId };
        const ctx = { viewer, today: '2026-12-26', asOf: 'now' };
        const mine = await getMyPendingTasks.run(ctx, { limit: 5 });
        expect(mine.data.incomplete).toBe(false);
        expect(mine.refs.map((r) => [r.id, r.title])).toEqual([[team, 'QA_TEST_team'], [tms, 'QA_TEST_tms']]);
        expect((await listTeamTasks.run(ctx, { limit: 5 })).refs.map((r) => r.id)).toEqual([team]);
        await listTmsTasks.run(ctx, { limit: 5 });
        const cards = await resolveRecords(viewer, [...mine.refs, { type: 'sales_project', id: team }, { type: 'lead', id: team }]);
        expect([...cards.values()]).toEqual(mine.refs);
      } finally {
        for (const t of ['tms_tasks', 'general_tasks', 'tms_projects', 'departments']) await rows(`DELETE FROM ${t} WHERE organization_id = :orgId`, { orgId });
      }
    });
  }, 60_000);

  it('sales project tools run as real SQL: own, assigned and hidden projects', async () => {
    const { searchSalesProjects, getSalesProject } = await import('../../lib/chat/user/tools/projects');
    const { resolveRecords } = await import('../../lib/chat/user/records');
    vi.spyOn(await import('../../lib/moduleConfigStore'), 'isModuleAccessAllowed').mockResolvedValue(true);
    await m.runAsOrg(orgId, async () => {
      const mk = async (name: string, status: string, owner: string | null, closing: string) =>
        (await m.db.Project.create({ project_name: name, client_name: 'QA_TEST_client', status, stage: 'quotation', approx_price: 1250000, created_by: owner, expected_closing_date: closing } as never)).get('id') as string;
      const ids: string[] = [];
      try {
        const open = await mk('QA_TEST_open', 'active', userId, '2027-01-15');
        const won = await mk('QA_TEST_won', 'won', userId, '2026-12-20');
        const hidden = await mk('QA_TEST_hidden', 'active', null, '2027-01-15');
        const assigned = await mk('QA_TEST_assigned', 'active', null, '2027-02-15');
        ids.push(open, won, hidden, assigned);
        await rows(`UPDATE projects SET assigned_technical_person_id = :userId WHERE id = :assigned`, { userId, assigned });
        await rows(`INSERT INTO project_timeline_events (id, project_id, at, "by", stage, label, remarks, organization_id, created_at, updated_at) VALUES (gen_random_uuid(), :open, now(), 'x', 'quotation', 'Remark added', 'Ring 9876543210', :orgId, now(), now())`, { open, orgId });
        const viewer = { userId, username: `qa_test_${orgId}`, name: 'QA', roleKey: 'QA_TEST_role', isPrivileged: false, viewAllDepartments: false, departmentId: '', departmentName: 'Sales', orgId };
        const ctx = { viewer, today: '2026-12-26', asOf: 'now' };
        const found = async (input: object) => (await searchSalesProjects.run(ctx, { limit: 10, ...input } as never)).refs.map((r) => r.id).sort();
        expect(await found({})).toEqual([open, assigned].sort());
        expect(await found({ status: 'won' })).toEqual([won]);
        expect(await found({ closingFrom: '2026-12-01', closingTo: '2027-01-31' })).toEqual([open, won].sort());
        expect(await found({ text: 'qa_test_open', stage: 'quotation' })).toEqual([open]);
        expect((await getSalesProject.run(ctx, { projectId: open })).data.project).toMatchObject({ approxValueInr: 1250000, expectedClosingDate: '2027-01-15', lastRemark: { text: 'Ring [phone]' } });
        expect((await getSalesProject.run(ctx, { projectId: hidden })).data.notFound).toBe(true);
        const cards = await resolveRecords(viewer, [open, hidden].map((id) => ({ type: 'sales_project' as const, id })));
        expect([...cards.values()].map((r) => r.id)).toEqual([open]);
      } finally {
        if (ids.length) for (const [t, k] of [['project_timeline_events', 'project_id'], ['projects', 'id']]) await rows(`DELETE FROM ${t} WHERE ${k} IN (:ids)`, { ids });
      }
    });
  }, 60_000);
});
