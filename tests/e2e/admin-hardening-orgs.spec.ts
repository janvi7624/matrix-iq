import { APIRequestContext, APIResponse, expect, request, test } from '@playwright/test';
import { db } from '../../lib/db';
import { hashPassword } from '../../lib/passwords';
import { abandonOrganization, insertOrganization } from '../../lib/platform/store';
import { listRoles } from '../../lib/roleStore';
import { runAsOrg } from '../../lib/tenant/context';
import { NANTA_ORG_ID } from '../../lib/tenant/organizations';
import { QA_PASSWORD } from './helpers/fixtures';

// The same rules in both kinds of organization: NANTA, where the top admin is
// the Super Admin, and a client organization, where it is the Admin
// (lib/orgTopRole.ts). Real sign-ins, real database, APIs called directly.
//
//  1. HR, Accounts and Administration rights follow the department's NAME
//     (findHrManagers, isAccountsPaymentActor, the partner approval chain), so
//     a manager must not be able to move a department into or out of one.
//  2. The last top admin can't be removed, and nobody below admin changes one.
//
// It renames departments and deactivates Super Admins, so it only runs against
// a database on this machine, and puts back what it found.

type Api = APIRequestContext;
type Department = { id: string; name: string; status: 'active' | 'inactive'; description: string; order: number; managerIds: string[] };

const RUN = `${Date.now()}`;
const text = async (res: APIResponse) => `${res.status()} ${await res.text()}`;

test.beforeAll(() => {
  const { host } = (db as unknown as { sequelize: { config: { host?: string } } }).sequelize.config;
  if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host ?? '')) throw new Error('admin-hardening-orgs.spec.ts only runs against a database on this machine.');
});

for (const kind of ['NANTA', 'client organization'] as const) {
  const isNanta = kind === 'NANTA';
  const topRole = isNanta ? 'superadmin' : 'admin';

  test.describe(kind, () => {
    const slug = `qa-hard-${RUN}`;
    const tag = (name: string) => `${isNanta ? '' : `${slug}.`}QA_TEST_org_${name}_${RUN}`;
    const users: Record<string, string> = {};
    const api: Record<string, Api> = {};
    const made: string[] = [];
    let orgId = NANTA_ORG_ID;
    let baseURL: string;
    let passwordHash: string;
    let start: Department[] = [];
    let otherTops: string[] = [];
    let tms: Department;
    let dept: Record<'team' | 'training' | 'closed' | 'HR' | 'Accounts' | 'Administration', Department>;

    const inOrg = <T>(fn: () => Promise<T>) => runAsOrg(orgId, async () => fn());
    const userRow = (name: string) =>
      inOrg(async () => {
        const row = (await db.User.findByPk(users[name], { paranoid: false }))!.get({ plain: true }) as Record<string, unknown>;
        for (const key of ['lastLoginAt', 'lastSeenAt', 'lastActiveAt', 'updatedAt', 'updated_at']) delete row[key];
        return row;
      });
    const addUser = (name: string, role: string, department: { id: string; name: string } | null) =>
      inOrg(async () => {
        const roleId = (await db.Role.findOne({ where: { key: role } as never }))!.get('id');
        const row = await db.User.create({ username: tag(name), email: `qa_${name}_${RUN}@example.invalid`, passwordHash, name: `QA ${name}`, roleId, status: 'active', department: department?.name ?? '', departmentId: department?.id ?? null } as never);
        users[name] = row.get('id') as string;
      });
    const signIn = async (name: string) => {
      const ctx = await request.newContext({ baseURL, extraHTTPHeaders: { origin: baseURL } });
      const res = await ctx.post('/api/auth/login', { data: { username: tag(name), password: QA_PASSWORD } });
      expect(res.status(), `sign-in as ${name}: ${await res.text()}`).toBe(200);
      api[name] = ctx;
    };
    const list = async () => (await (await api.top.get('/api/admin/departments')).json()) as Department[];
    const shape = (rows: Department[]) => rows.map(({ id, name, status, managerIds }) => ({ id, name, status, managerIds })).sort((a, b) => a.id.localeCompare(b.id));
    const edit = async (who: Api, id: string, data: Record<string, unknown>) => who.patch(`/api/admin/departments/${id}`, { data });
    const ok = async (res: APIResponse) => expect(res.status(), await text(res)).toBe(200);
    const add = async (name: string, managerIds: string[] = []) => {
      const res = await api.top.post('/api/admin/departments', { data: { name } });
      expect(res.status(), await text(res)).toBe(201);
      const row = (await res.json()) as Department;
      made.push(row.id);
      if (managerIds.length) await ok(await edit(api.top, row.id, { managerIds }));
      return { ...row, managerIds };
    };

    /** What `who` can really do, asked from the APIs themselves. */
    const rights = async (who: Api, name: string) => {
      const managers = (await (await who.get('/api/departments/managers')).json()) as Record<string, { id: string }[]>;
      const has = async (path: string) => (await who.get(path)).status() === 200;
      return [
        (await has('/api/hr/assets')) && 'HR: every asset',
        (await has('/api/hr/employees')) && 'HR: employees',
        (await has('/api/accounts/payments')) && 'Accounts: payment queue',
        ...['HR', 'Accounts', 'Administration', 'Management'].filter((d) => managers[d]?.some((m) => m.id === users[name])).map((d) => `approves as ${d}`)
      ].filter(Boolean);
    };

    test.beforeAll(async ({}, testInfo) => {
      test.setTimeout(300_000);
      baseURL = testInfo.project.use.baseURL!;
      passwordHash = await hashPassword(QA_PASSWORD);
      if (!isNanta) orgId = await insertOrganization({ slug, name: `QA ${slug}`, legalName: `QA ${slug}`, status: 'active', trialEndsAt: null, profile: { plan: 'enterprise' } as never });
      await inOrg(() => listRoles());

      if (isNanta) {
        otherTops = await inOrg(async () => {
          const roleId = (await db.Role.findOne({ where: { key: 'superadmin' } as never }))!.get('id');
          return (await db.User.findAll({ where: { roleId, status: 'active' } as never, attributes: ['id'] })).map((u) => u.get('id') as string);
        });
      }
      await addUser('top', topRole, null);
      await signIn('top');
      start = await list(); // also creates the built-in departments

      for (const name of ['manager', 'hrHead', 'accountsHead']) await addUser(name, name === 'manager' ? 'manager' : 'user', null);
      const named = async (name: string, managerIds: string[]) => {
        const row = start.find((d) => d.name === name) ?? (await add(name));
        if (row.status !== 'active') await ok(await edit(api.top, row.id, { status: 'active' }));
        await ok(await edit(api.top, row.id, { managerIds }));
        return { ...row, managerIds, status: 'active' as const };
      };
      dept = {
        HR: await named('HR', [users.hrHead]),
        Accounts: await named('Accounts', [users.accountsHead]),
        Administration: await named('Administration', []),
        team: await add(`QA Team ${RUN}`, [users.manager]),
        // A second department whose name starts with HR: a real company has one.
        training: await add(`HR Training ${RUN}`, [users.manager]),
        // Switched off, with the manager still listed on it.
        closed: await add(`QA Closed ${RUN}`, [users.manager])
      };
      await ok(await edit(api.top, dept.closed.id, { status: 'inactive' }));
      tms = (await list()).find((d) => d.name === 'AI') ?? (await add('AI'));

      await addUser('hr', 'hr', dept.team);
      await addUser('technicalManager', 'technical-manager', tms);
      await addUser('departmentHead', 'user', dept.team);
      await addUser('staff', 'user', dept.team);
      await addUser('teamTop', topRole, dept.team);
      await addUser('tmsTop', topRole, tms);
      await ok(await edit(api.top, dept.team.id, { managerIds: [users.manager, users.departmentHead, users.hr] }));
      await ok(await edit(api.top, dept.HR.id, { managerIds: [users.hrHead, users.hr] }));
      if (isNanta) await addUser('admin', 'admin', dept.team);
      for (const name of ['manager', 'hr', 'hrHead', 'accountsHead', 'technicalManager', 'departmentHead', ...(isNanta ? ['admin'] : [])]) await signIn(name);
    });

    test.afterAll(async () => {
      test.setTimeout(120_000);
      if (otherTops.length) await inOrg(() => db.User.update({ status: 'active' } as never, { where: { id: otherTops } as never }));
      const cleaner = api.tmsTop ?? api.top; // the last test ends the other one's sign-in
      if (isNanta && cleaner) {
        for (const d of start) await edit(cleaner, d.id, { name: d.name, status: d.status, managerIds: d.managerIds }).catch(() => undefined);
        await cleaner.post('/api/admin/departments/reorder', { data: { orderedIds: [...start].sort((a, b) => a.order - b.order).map((d) => d.id) } }).catch(() => undefined);
      }
      await Promise.all(Object.values(api).map((a) => a.dispose()));
      await inOrg(async () => {
        if (Object.keys(users).length) await db.User.destroy({ where: { id: Object.values(users) }, force: true } as never);
        if (made.length) await db.Department.destroy({ where: { id: made }, force: true } as never);
      });
      if (!isNanta && orgId !== NANTA_ORG_ID) await abandonOrganization(orgId);
    });

    test('the rights checked here are real: the heads of HR and Accounts have them, the manager does not', async () => {
      expect(await rights(api.hrHead, 'hrHead')).toEqual(expect.arrayContaining(['HR: every asset', 'approves as HR']));
      expect(await rights(api.accountsHead, 'accountsHead')).toEqual(['Accounts: payment queue', 'approves as Accounts']);
      expect(await rights(api.manager, 'manager')).toEqual([]);
    });

    test.describe('a manager cannot gain HR, Accounts or Administration rights through departments', () => {
      // Each path is what a manager would send. `before`: set up by the top admin.
      const order = async (first: string) => [first, ...(await list()).sort((a, b) => a.order - b.order).map((d) => d.id).filter((id) => id !== first)];
      const reorder = async (who: Api, orderedIds: string[]) => who.post('/api/admin/departments/reorder', { data: { orderedIds } });
      const swap = (name: 'HR' | 'Accounts' | 'Administration') => async () => [
        await edit(api.manager, dept[name].id, { name: `QA was ${name} ${RUN}` }),
        await edit(api.manager, dept.team.id, { name })
      ];
      const paths: Record<string, { before?: () => Promise<void>; send: () => Promise<APIResponse[]> }> = {
        'renaming their own department to an HR name': { send: async () => [await edit(api.manager, dept.team.id, { name: 'HR & Admin' })] },
        'swapping names with HR': { send: swap('HR') },
        'swapping names with Accounts': { send: swap('Accounts') },
        'swapping names with Administration': { send: swap('Administration') },
        'deactivating HR, so the next HR-named department counts': { send: async () => [await edit(api.manager, dept.HR.id, { status: 'inactive' })] },
        'moving their HR-named department above HR': { send: async () => [await reorder(api.manager, await order(dept.training.id))] },
        'switching on a closed Accounts department they are still listed on': {
          before: async () => {
            await ok(await edit(api.top, dept.Accounts.id, { name: `QA old Accounts ${RUN}` }));
            await ok(await edit(api.top, dept.closed.id, { name: 'Accounts' }));
          },
          send: async () => [await edit(api.manager, dept.closed.id, { status: 'active' })]
        }
      };

      test.afterEach(async () => {
        // Names first go aside, so that a swap can be undone in any order.
        const now = await list();
        for (const d of Object.values(dept)) if (now.find((x) => x.id === d.id)!.name !== d.name) await ok(await edit(api.top, d.id, { name: `QA aside ${d.id}` }));
        for (const [key, d] of Object.entries(dept)) await ok(await edit(api.top, d.id, { name: d.name, status: key === 'closed' ? 'inactive' : 'active' }));
        await ok(await reorder(api.top, [dept.HR.id, ...(await order(dept.HR.id)).slice(1).filter((id) => id !== dept.training.id), dept.training.id]));
      });

      for (const [what, path] of Object.entries(paths)) {
        test(what, async () => {
          await path.before?.();
          const before = { manager: await rights(api.manager, 'manager'), head: await rights(api.hrHead, 'hrHead'), rows: shape(await list()) };
          const answers = await path.send();
          const after = { manager: await rights(api.manager, 'manager'), head: await rights(api.hrHead, 'hrHead'), rows: shape(await list()) };
          expect.soft(after.manager, 'rights of the manager').toEqual(before.manager);
          expect.soft(after.head, 'rights of the HR head').toEqual(before.head);
          expect.soft(after.rows, 'departments').toEqual(before.rows);
          for (const res of answers) expect.soft(res.status(), await text(res)).toBe(403);
        });
      }

      test('creating one, or bringing a deleted one back, gives nobody any rights', async () => {
        const gone = await add('HR & People', [users.manager]);
        // Put away by the top admin, as the screen does.
        await ok(await api.top.delete(`/api/admin/departments/${gone.id}`));
        for (const name of ['HR & People', 'Accounts 2', 'Administration 2']) {
          const res = await api.manager.post('/api/admin/departments', { data: { name, managerIds: [users.manager] } });
          expect(res.status(), await text(res)).toBe(201);
          const row = (await res.json()) as Department;
          made.push(row.id);
          expect(row.managerIds).toEqual([]);
          const first = await reorder(api.manager, await order(row.id));
          expect([200, 403]).toContain(first.status());
          expect(await rights(api.manager, 'manager'), name).toEqual([]);
          expect(await rights(api.hrHead, 'hrHead'), name).toContain('HR: every asset');
          await ok(await api.top.delete(`/api/admin/departments/${row.id}`));
        }
        expect((await api.manager.delete(`/api/admin/departments/${dept.HR.id}`)).status()).toBe(403);
      });

      test('choosing which roles or departments see an HR or Accounts module', async () => {
        const modules = (await (await api.top.get('/api/admin/modules')).json()) as { id: string; key: string; visibleToRoles: string[]; visibleToDepartments?: string[] }[];
        const before = await rights(api.manager, 'manager');
        for (const key of ['hr-employees', 'accounts-payments']) {
          const row = modules.find((m) => m.key === key)!;
          const res = await api.manager.patch(`/api/admin/modules/${row.id}`, { data: { visibleToRoles: [...row.visibleToRoles, 'manager'] } });
          expect.soft(await rights(api.manager, 'manager'), `after changing ${key}`).toEqual(before);
          expect.soft(res.status(), await text(res)).toBe(403);
          await ok(await api.top.patch(`/api/admin/modules/${row.id}`, { data: { visibleToRoles: row.visibleToRoles } }));
        }
        const keys = modules.filter((m) => !m.visibleToDepartments?.length || m.visibleToDepartments.includes(dept.team.name) || /^(hr-|accounts-)/.test(m.key)).map((m) => m.key);
        await ok(await api.manager.put(`/api/admin/departments/${dept.team.id}/modules`, { data: { keys } }));
        expect.soft(await rights(api.manager, 'manager'), 'after changing Features').toEqual(before);
      });

      test('the manager still edits the description, also with the name, status and managers sent back unchanged', async () => {
        const row = (await list()).find((d) => d.id === dept.team.id)!;
        await ok(await edit(api.manager, row.id, { description: 'by the manager' }));
        await ok(await edit(api.manager, row.id, { description: 'again', name: row.name, status: row.status, managerIds: row.managerIds }));
        expect((await list()).find((d) => d.id === row.id)).toMatchObject({ name: row.name, status: row.status, description: 'again' });
        // A refused change takes nothing else with it.
        const res = await edit(api.manager, row.id, { description: 'not this', name: `${row.name} 2` });
        expect(res.status()).toBe(403);
        expect(await res.text()).toContain('Only an Admin or Super Admin can rename a department');
        expect((await list()).find((d) => d.id === row.id)).toMatchObject({ name: row.name, description: 'again' });
        // Ordinary departments can still be put in another order.
        const ids = (await list()).sort((a, b) => a.order - b.order).map((d) => d.id).filter((id) => id !== row.id);
        await ok(await reorder(api.manager, [...ids, row.id]));
      });

      test('admins still rename, switch off and reorder', async () => {
        for (const who of isNanta ? ['top', 'admin'] : ['top']) {
          await ok(await edit(api[who], dept.team.id, { name: `QA renamed by ${who} ${RUN}`, status: 'inactive' }));
          expect((await list()).find((d) => d.id === dept.team.id)).toMatchObject({ name: `QA renamed by ${who} ${RUN}`, status: 'inactive' });
          await ok(await edit(api[who], dept.team.id, { name: dept.team.name, status: 'active' }));
          await ok(await reorder(api[who], await order(dept.training.id)));
        }
      });

      test('the edit form shows the name field to admins only', async ({ browser }) => {
        for (const [who, shown] of [['manager', 0], ['top', 1]] as [string, number][]) {
          const context = await browser.newContext({ baseURL, storageState: await api[who].storageState() });
          const page = await context.newPage();
          await page.goto('/admin/departments');
          await page.getByRole('button', { name: `Actions for ${dept.team.name}` }).click();
          await expect(page.getByText(/^(Deactivate|Activate)$/)).toHaveCount(shown);
          await page.getByText(/^Edit$/).click();
          await expect(page.getByLabel('Description (optional)')).toBeVisible();
          await expect(page.getByLabel('Department name')).toHaveCount(shown);
          await page.getByLabel('Description (optional)').fill(`typed by ${who}`);
          await page.getByRole('button', { name: 'Save changes' }).click();
          await expect(page.getByLabel('Description (optional)')).toHaveCount(0);
          expect((await list()).find((d) => d.id === dept.team.id)).toMatchObject({ name: dept.team.name, description: `typed by ${who}` });
          await context.close();
        }
      });
    });

    const NO_WORK = { projects: [], tasks: [], leads: [], quotations: [] };
    /** Every way in the app to change or remove an account, as [what, call]. */
    const changes = (who: Api, name: string): [string, () => Promise<APIResponse>][] => {
      const id = users[name];
      const patch = (path: string, data: Record<string, unknown>) => () => who.patch(path, { data });
      return [
        ['User Management: role', patch(`/api/admin/users/${id}`, { role: 'user' })],
        ['User Management: inactive', patch(`/api/admin/users/${id}`, { status: 'inactive' })],
        ['User Management: delete', () => who.delete(`/api/admin/users/${id}`)],
        ['HR Employees: role', patch(`/api/hr/employees/${id}`, { name: 'QA x', role: 'user' })],
        ['TMS Users: role', patch(`/api/tms/users/${id}`, { role: 'engineer' })],
        ['TMS Users: inactive', patch(`/api/tms/users/${id}`, { status: 'inactive' })],
        ['Employee Exit', () => who.post(`/api/employee-exit/${id}/commit`, { data: { reassignments: NO_WORK } })],
        ['Employee Exit: delete', () => who.delete(`/api/employee-exit/${id}`)]
      ];
    };

    test('nobody below admin may change a top admin', async () => {
      // 168 requests one after another: close to the usual 60 seconds on a busy machine.
      test.setTimeout(180_000);
      for (const who of ['manager', 'hr', 'technicalManager', 'departmentHead']) {
        for (const name of ['teamTop', 'tmsTop', 'top']) {
          const more: [string, () => Promise<APIResponse>][] = [
            ['User Management: password', () => api[who].patch(`/api/admin/users/${users[name]}`, { data: { password: 'Taken@12345' } })],
            ['User Management: email', () => api[who].patch(`/api/admin/users/${users[name]}`, { data: { email: 'taken@example.invalid' } })],
            ['User Management: reset', () => api[who].post(`/api/admin/users/${users[name]}/resend-welcome-email`)],
            ['HR Employees: email', () => api[who].patch(`/api/hr/employees/${users[name]}`, { data: { name: 'QA x', email: 'taken@example.invalid' } })],
            ['HR Employees: phone', () => api[who].patch(`/api/hr/employees/${users[name]}`, { data: { name: 'QA x', phone: '9000000000' } })],
            ['TMS Users: password', () => api[who].patch(`/api/tms/users/${users[name]}`, { data: { password: 'Taken@12345' } })]
          ];
          for (const [what, send] of [...changes(api[who], name), ...more]) {
            const before = await userRow(name);
            const res = await send();
            expect.soft([403, 404], `${who} → ${name}, ${what}: ${await text(res)}`).toContain(res.status());
            expect.soft(await userRow(name), `${who} → ${name}, ${what}`).toEqual(before);
          }
        }
      }
    });

    if (isNanta) {
      test('an Admin is below the top here, and cannot change a Super Admin', async () => {
        for (const [what, send] of changes(api.admin, 'tmsTop')) {
          const before = await userRow('tmsTop');
          const res = await send();
          expect.soft([403, 404], `${what}: ${await text(res)}`).toContain(res.status());
          expect.soft(await userRow('tmsTop'), what).toEqual(before);
        }
      });
    }

    test('one of several top admins can be exited; the last one cannot be changed or removed, by anyone', async () => {
      // The Super Admins that were here before step aside until the end.
      if (otherTops.length) await inOrg(() => db.User.update({ status: 'inactive' } as never, { where: { id: otherTops } as never }));
      const left = await api.top.post(`/api/employee-exit/${users.teamTop}/commit`, { data: { reassignments: NO_WORK } });
      await ok(left);
      expect(await userRow('teamTop')).toMatchObject({ status: 'inactive' });

      // The last one sits in a technical department, where TMS Users reaches it too.
      await signIn('tmsTop');
      await ok(await api.tmsTop.post(`/api/employee-exit/${users.top}/commit`, { data: { reassignments: NO_WORK } }));
      const before = await userRow('tmsTop');
      const callers = ['tmsTop', ...(isNanta ? ['admin'] : []), 'manager', 'hr', 'technicalManager', 'departmentHead'];
      for (const who of callers) {
        for (const [what, send] of changes(api[who], 'tmsTop')) {
          const res = await send();
          expect.soft([400, 403, 404], `${who}, ${what}: ${await text(res)}`).toContain(res.status());
          const now = await userRow('tmsTop');
          expect.soft(now, `${who}, ${what}`).toEqual(before);
          if (now.roleId !== before.roleId || now.status !== before.status) await inOrg(() => db.User.update({ roleId: before.roleId, status: before.status, name: before.name } as never, { where: { id: users.tmsTop } as never }));
        }
      }
      // Its role cannot be taken apart either.
      const roleId = before.roleId as string;
      const role = await inOrg(async () => (await db.Role.findByPk(roleId))!.get({ plain: true }));
      for (const data of [{ status: 'inactive' }, { isPrivileged: false }, { permissions: {} }]) expect((await api.tmsTop.patch(`/api/admin/roles/${roleId}`, { data })).status()).toBe(403);
      expect([400, 403]).toContain((await api.tmsTop.delete(`/api/admin/roles/${roleId}`)).status());
      expect(await inOrg(async () => (await db.Role.findByPk(roleId))!.get({ plain: true }))).toEqual(role);
      // An ordinary edit of the last one still works.
      await ok(await api.tmsTop.patch(`/api/admin/users/${users.tmsTop}`, { data: { phone: '9000000009', role: topRole, status: 'active' } }));
      // The next test and the clean-up sign in as this one.
      await inOrg(() => db.User.update({ status: 'active' } as never, { where: { id: [users.top, users.teamTop] } as never }));
    });

    if (!isNanta) {
      test('the two organizations stay apart: NANTA accounts and departments cannot be reached from here', async () => {
        const other = await runAsOrg(NANTA_ORG_ID, async () => ({ user: await db.User.findOne(), department: (await db.Department.findOne())! }));
        const id = other.department.get('id') as string;
        expect((await edit(api.top, id, { name: 'taken' })).status()).toBe(404);
        if (other.user) expect((await api.top.patch(`/api/admin/users/${other.user.get('id')}`, { data: { status: 'inactive' } })).status()).toBe(404);
        const after = await runAsOrg(NANTA_ORG_ID, async () => (await db.Department.findByPk(id))!);
        expect(after.get('name')).toBe(other.department.get('name'));
      });
    }
  });
}
