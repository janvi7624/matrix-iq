import { APIRequestContext, APIResponse, expect, request, test } from '@playwright/test';
import { db } from '../../lib/db';
import { hashPassword } from '../../lib/passwords';
import { NANTA_ORG_ID } from '../../lib/tenant/organizations';
import { QA_PASSWORD } from './helpers/fixtures';

// The admin, HR, TMS and Employee Exit rules, against the real app: a real
// sign-in, the real roles and the real database, calling the APIs directly. A
// hidden button is never the protection. The unit tests (adminHardening,
// employeeAccountRules, resendWelcomeEmailAccess) cover the same rules with
// sign-in and storage replaced; this proves the pieces work together.
//
// Every refusal is checked twice: the answer, and that the rows did not change.
//
// It changes who manages a department and creates Super Admins, so it only runs
// against a database on this machine.

type Who = 'superadmin' | 'admin' | 'manager' | 'hr' | 'technicalManager' | 'departmentHead' | 'partner';
const BELOW_ADMIN: Who[] = ['manager', 'hr', 'technicalManager', 'departmentHead', 'partner'];
const ADMINS: Who[] = ['admin', 'superadmin'];
const ROLE: Record<Who, string> = { superadmin: 'superadmin', admin: 'admin', manager: 'manager', hr: 'hr', technicalManager: 'technical-manager', departmentHead: 'user', partner: 'partner-user' };

const RUN = `${Date.now()}`;
const tag = (name: string) => `QA_TEST_hard_${name}_${RUN}`;
const NO_USER = '00000000-0000-0000-0000-000000000000';

const users = {} as Record<string, { id: string; username: string; email: string }>;
const as = {} as Record<Who, APIRequestContext>;
const created: { users: string[]; departments: string[]; roles: string[]; partners: string[]; quotations: string[] } = { users: [], departments: [], roles: [], partners: [], quotations: [] };
let baseURL: string;
let passwordHash: string;
let team: { id: string; name: string };
let elsewhere: { id: string; name: string };
let hrDepartment: { id: string; managerIds: string[] };
let partnerId: string;
let privilegedRole: { id: string; key: string };
let plainRole: { id: string; key: string };

async function addUser(name: string, roleKey: string, departmentId: string, department: string, extra: Record<string, unknown> = {}) {
  const role = await db.Role.findOne({ where: { key: roleKey, organization_id: NANTA_ORG_ID } as never });
  if (!role) throw new Error(`No role "${roleKey}"`);
  // .invalid can never receive mail.
  const row = { username: tag(name), email: `${tag(name)}@example.invalid` };
  const user = await db.User.create({ ...row, passwordHash, name: `QA ${name}`, roleId: role.get('id'), status: 'active', department, departmentId, ...extra } as never);
  users[name] = { id: user.get('id') as string, ...row };
  created.users.push(users[name].id);
  return users[name];
}

async function signIn(name: string): Promise<APIRequestContext> {
  const api = await request.newContext({ baseURL, extraHTTPHeaders: { origin: baseURL } });
  const res = await api.post('/api/auth/login', { data: { username: users[name].username, password: QA_PASSWORD } });
  expect(res.status(), `sign-in as ${name}: ${await res.text()}`).toBe(200);
  return api;
}

const userRow = async (name: string) => {
  const row = (await db.User.findByPk(users[name].id, { paranoid: false }))!.get({ plain: true }) as Record<string, unknown>;
  // Signing in and using the app moves these by themselves.
  for (const key of ['lastLoginAt', 'lastSeenAt', 'lastActiveAt', 'updatedAt', 'updated_at']) delete row[key];
  return row;
};
const roleRow = async (id: string) => (await db.Role.findByPk(id))!.get({ plain: true });
const roleCount = () => db.Role.count();
const departmentRow = async (id: string) => (await db.Department.findByPk(id))!.get({ plain: true }) as Record<string, unknown>;
const text = async (res: APIResponse) => `${res.status()} ${await res.text()}`;

/** Refused, and `read` gives the same answer after as before. */
async function refused(send: () => Promise<APIResponse>, read: () => Promise<unknown>, what: string, message?: string) {
  const before = await read();
  const res = await send();
  expect([403, 404], `${what}: ${await text(res)}`).toContain(res.status());
  if (message) expect(await res.text(), what).toContain(message);
  expect(await read(), `${what}: nothing changed`).toEqual(before);
}

const NO_WORK = { projects: [], tasks: [], leads: [], quotations: [] };
const exit = (api: APIRequestContext, id: string) => api.post(`/api/employee-exit/${id}/commit`, { data: { reassignments: NO_WORK } });
const hire = (api: APIRequestContext, name: string, data: Record<string, unknown> = {}) =>
  api.post('/api/hr/employees', { data: { username: tag(name), password: 'Joined@12345', name: `QA ${name}`, email: `${tag(name)}@example.invalid`, departmentId: elsewhere.id, ...data } });
const findNew = async (name: string) => (await db.User.findOne({ where: { username: tag(name) } as never, paranoid: false }))?.get({ plain: true }) as Record<string, unknown> | undefined;
const remove = (api: APIRequestContext, id: string) => api.delete(`/api/employee-exit/${id}`);
const resend = (api: APIRequestContext, id: string) => api.post(`/api/admin/users/${id}/resend-welcome-email`);

test.beforeAll(async ({}, testInfo) => {
  test.setTimeout(300_000);
  const { host } = (db as unknown as { sequelize: { config: { host?: string } } }).sequelize.config;
  if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host ?? '')) throw new Error('admin-hardening.spec.ts only runs against a database on this machine.');
  baseURL = testInfo.project.use.baseURL!;
  passwordHash = await hashPassword(QA_PASSWORD);

  const seedDepartment = await db.Department.create({ name: tag('Seed'), status: 'active' } as never);
  created.departments.push(seedDepartment.get('id') as string);
  await addUser('superadmin', 'superadmin', seedDepartment.get('id') as string, tag('Seed'));
  as.superadmin = await signIn('superadmin');

  // Departments and roles are made through the API: the app keeps both lists in
  // memory, so rows written behind its back would not be seen.
  const makeDepartment = async (name: string) => {
    const res = await as.superadmin.post('/api/admin/departments', { data: { name } });
    expect(res.status(), await text(res)).toBe(201);
    const department = (await res.json()) as { id: string; name: string };
    created.departments.push(department.id);
    return department;
  };
  const makeRole = async (label: string, isPrivileged: boolean) => {
    const res = await as.superadmin.post('/api/admin/roles', { data: { label, isPrivileged, permissions: {} } });
    expect(res.ok(), await text(res)).toBe(true);
    const role = (await res.json()) as { id: string; key: string };
    created.roles.push(role.id);
    return role;
  };
  team = await makeDepartment(tag('Team'));
  elsewhere = await makeDepartment(tag('Elsewhere'));
  privilegedRole = await makeRole(tag('panel'), true);
  plainRole = await makeRole(tag('plain'), false);

  // "HR manager" means a manager of the first department whose name starts with HR.
  const departments = (await (await as.superadmin.get('/api/admin/departments')).json()) as { id: string; name: string; managerIds: string[] }[];
  const existingHr = departments.find((d) => /^hr\b/i.test(d.name.trim()));
  hrDepartment = existingHr ? { id: existingHr.id, managerIds: existingHr.managerIds } : { id: (await makeDepartment(`HR ${tag('hr')}`)).id, managerIds: [] };

  const partner = await db.Partner.create({ partner_code: `QA-${RUN}`, company_name: tag('Partner'), status: 'active', onboarded_at: new Date() } as never);
  partnerId = partner.get('id') as string;
  created.partners.push(partnerId);

  let ai = await db.Department.findOne({ where: { name: 'AI', organization_id: NANTA_ORG_ID } as never });
  if (!ai) {
    ai = await db.Department.create({ name: 'AI', status: 'active' } as never);
    created.departments.push(ai.get('id') as string);
  }
  const aiId = ai.get('id') as string;

  for (const who of ['admin', 'manager', 'hr', 'departmentHead'] as Who[]) await addUser(who, ROLE[who], team.id, team.name);
  await addUser('technicalManager', 'technical-manager', aiId, 'AI');
  await addUser('partner', 'partner-user', team.id, team.name, { partnerId });

  // The accounts nobody below admin may touch, in the team and in a TMS department.
  for (const [where, id, name] of [['team', team.id, team.name], ['tms', aiId, 'AI']]) {
    await addUser(`${where}Superadmin`, 'superadmin', id, name);
    await addUser(`${where}Admin`, 'admin', id, name);
    await addUser(`${where}Manager`, 'manager', id, name);
    await addUser(`${where}Panel`, privilegedRole.key, id, name);
    await addUser(`${where}PartnerRole`, 'partner-user', id, name);
    await addUser(`${where}PartnerAccount`, 'user', id, name, { partnerId });
  }
  await addUser('tmsOtherManager', 'technical-manager', aiId, 'AI');
  await addUser('tmsEngineer', 'engineer', aiId, 'AI');
  for (const name of ['staff', 'staffToExit', 'staffToExitHr', 'staffToReset']) await addUser(name, 'user', team.id, team.name);
  await addUser('outsider', 'user', elsewhere.id, elsewhere.name);
  await addUser('leaver', 'admin', elsewhere.id, elsewhere.name);

  // The Super Admin decides who manages what (also the "admins still can" case).
  const heads = ['manager', 'hr', 'departmentHead'].map((n) => users[n].id);
  for (const [id, managerIds] of [[team.id, heads], [hrDepartment.id, [...hrDepartment.managerIds, users.hr.id]]] as const) {
    const res = await as.superadmin.patch(`/api/admin/departments/${id}`, { data: { managerIds } });
    expect(res.status(), await text(res)).toBe(200);
  }

  // After the departments: "department head" is written into the sign-in token.
  for (const who of Object.keys(ROLE) as Who[]) if (who !== 'superadmin') as[who] = await signIn(who);
});

test.afterAll(async () => {
  if (hrDepartment && as.superadmin) await as.superadmin.patch(`/api/admin/departments/${hrDepartment.id}`, { data: { managerIds: hrDepartment.managerIds } }).catch(() => undefined);
  await Promise.all(Object.values(as).map((api) => api.dispose()));
  const gone = async (model: { destroy: (options: never) => Promise<unknown> }, id: string[]) => {
    if (id.length) await model.destroy({ where: { id }, force: true } as never);
  };
  await gone(db.Quotation, created.quotations);
  await gone(db.User, created.users);
  await gone(db.Partner, created.partners);
  await gone(db.Role, created.roles);
  await gone(db.Department, created.departments);
});

test.describe('refused below admin, and nothing changes', () => {
  for (const who of BELOW_ADMIN) {
    test(`${who}: roles cannot be created, edited or cloned`, async () => {
      const own = (await db.Role.findOne({ where: { key: ROLE[who], organization_id: NANTA_ORG_ID } as never }))!.get('id') as string;
      const everything = { viewAllDepartments: true, manageUsers: true, manageRoles: true, modules: {} };
      const message = who === 'manager' ? 'Only an Admin or Super Admin can change roles' : undefined;
      await refused(() => as[who].post('/api/admin/roles', { data: { label: tag(`by_${who}`), isPrivileged: true, permissions: everything } }), roleCount, 'create', message);
      await refused(() => as[who].patch(`/api/admin/roles/${own}`, { data: { isPrivileged: true, permissions: everything } }), () => roleRow(own), 'own role', message);
      await refused(() => as[who].patch(`/api/admin/roles/${plainRole.id}`, { data: { isPrivileged: true } }), () => roleRow(plainRole.id), 'another role', message);
      await refused(() => as[who].post(`/api/admin/roles/${privilegedRole.id}/clone`, { data: { label: tag(`clone_${who}`) } }), roleCount, 'clone', message);
      await refused(() => as[who].delete(`/api/admin/roles/${plainRole.id}`), () => roleRow(plainRole.id), 'delete');
    });

    test(`${who}: cannot change who manages a department`, async () => {
      const read = () => departmentRow(elsewhere.id);
      const message = who === 'manager' ? 'Only an Admin or Super Admin can change who manages a department' : undefined;
      await refused(() => as[who].patch(`/api/admin/departments/${elsewhere.id}`, { data: { managerIds: [users[who].id], description: 'taken' } }), read, 'add themselves', message);
      await refused(() => as[who].patch(`/api/admin/departments/${team.id}`, { data: { managerIds: [] } }), () => departmentRow(team.id), 'remove everyone', message);
    });

    test(`${who}: cannot write AI settings or the organization through Settings`, async () => {
      const read = async () => (await db.AppConfig.findAll({ attributes: ['id', 'organization_id', 'aiSettings'], order: [['id', 'ASC']] })).map((r) => r.get({ plain: true }));
      await as[who].get('/api/admin/settings'); // makes the row on an empty database
      const before = await read();
      const res = await as[who].patch('/api/admin/settings', { data: { aiSettings: { taken: true }, organization_id: NO_USER } });
      expect(res.status(), await text(res)).toBe(who === 'manager' ? 200 : 403);
      const after = await read();
      if (before.length) expect(after).toEqual(before);
      expect(JSON.stringify(after)).not.toContain('taken');
      expect(JSON.stringify(after)).not.toContain(NO_USER);
    });

    test(`${who}: cannot reset the password of a protected account, their own, or someone outside their department`, async () => {
      for (const name of ['teamSuperadmin', 'teamAdmin', 'teamManager', 'teamPanel', 'teamPartnerRole', who, 'outsider']) {
        await refused(() => resend(as[who], users[name].id), () => userRow(name), name);
      }
    });

    test(`${who}: TMS Users cannot change a protected account`, async () => {
      for (const name of ['tmsSuperadmin', 'tmsAdmin', 'tmsManager', 'tmsPanel', 'tmsPartnerRole', 'tmsPartnerAccount']) {
        for (const data of [{ password: 'Taken@12345' }, { email: 'taken@example.invalid' }, { role: 'engineer' }, { status: 'inactive' }, { name: 'Taken' }]) {
          await refused(() => as[who].patch(`/api/tms/users/${users[name].id}`, { data }), () => userRow(name), `${name} ${JSON.stringify(data)}`);
        }
      }
    });

    test(`${who}: HR Employees cannot change the email or role of a protected account, or give out such a role`, async () => {
      for (const name of ['teamSuperadmin', 'teamAdmin', 'teamManager', 'teamPanel', 'teamPartnerRole', 'teamPartnerAccount']) {
        for (const data of [{ name: 'Taken', email: 'taken@example.invalid' }, { name: 'Taken', role: 'hr' }]) {
          await refused(() => as[who].patch(`/api/hr/employees/${users[name].id}`, { data }), () => userRow(name), `${name} ${JSON.stringify(data)}`);
        }
      }
      for (const role of ['superadmin', 'admin', 'manager', privilegedRole.key, 'partner-user', 'partner-admin']) {
        await refused(() => as[who].patch(`/api/hr/employees/${users.staff.id}`, { data: { name: 'Taken', role } }), () => userRow('staff'), `give ${role}`);
      }
      await refused(() => as[who].patch(`/api/hr/employees/${users[who].id}`, { data: { name: 'Taken', role: 'accounts' } }), () => userRow(who), 'own role');
    });

    test(`${who}: Employee Exit cannot exit or delete a protected account or their own`, async () => {
      for (const name of ['teamSuperadmin', 'teamAdmin', 'teamManager', 'teamPanel', 'teamPartnerRole', 'teamPartnerAccount', who, 'outsider']) {
        await refused(() => exit(as[who], users[name].id), () => userRow(name), `exit ${name}`);
        const before = await userRow(name);
        const res = await remove(as[who], users[name].id);
        // 400 is the older "not your own account" answer.
        expect(name === who ? [400, 403] : [403, 404], `delete ${name}: ${await text(res)}`).toContain(res.status());
        expect(await userRow(name)).toEqual(before);
      }
    });
  }
});

test.describe('creating accounts and departments', () => {
  /** Refused, no account exists, and the department's managers are the same. */
  async function notCreated(send: () => Promise<APIResponse>, name: string, message?: string) {
    const before = [await db.User.count({ paranoid: false }), await departmentRow(elsewhere.id)];
    const res = await send();
    expect(res.status(), await text(res)).toBe(403);
    if (message) expect(await res.text()).toContain(message);
    expect(await findNew(name)).toBeUndefined();
    expect([await db.User.count({ paranoid: false }), await departmentRow(elsewhere.id)]).toEqual(before);
  }

  for (const who of BELOW_ADMIN) {
    test(`${who}: HR Employees refuses protected and partner roles, and a new department manager`, async () => {
      for (const role of ['superadmin', 'admin', 'manager', privilegedRole.key, 'partner-user', 'partner-admin', 'no-such-role']) {
        await notCreated(() => hire(as[who], `hire_${who}`, { role }), `hire_${who}`, who === 'hr' ? 'Only an Admin can give this role' : undefined);
      }
      await notCreated(() => hire(as[who], `hire_${who}`, { isDepartmentManager: true }), `hire_${who}`, who === 'hr' ? 'Only an Admin or Super Admin can make someone a department manager' : undefined);
    });

    test(`${who}: User Management refuses protected and partner roles, and other departments`, async () => {
      const add = (data: Record<string, unknown>) => as[who].post('/api/admin/users', { data: { username: tag(`add_${who}`), password: 'Joined@12345', name: 'QA add', department: team.name, ...data } });
      for (const role of ['superadmin', 'admin', 'manager', privilegedRole.key, 'partner-user', 'partner-admin']) await notCreated(() => add({ role }), `add_${who}`);
      await notCreated(() => add({ role: 'user', department: elsewhere.name }), `add_${who}`);
    });

    test(`${who}: the Excel import is closed`, async () => {
      const before = await db.User.count({ paranoid: false });
      const res = await as[who].post('/api/admin/users/import/commit', { multipart: { file: { name: 'x.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('x') } } });
      expect(res.status(), await text(res)).toBe(403);
      expect(await db.User.count({ paranoid: false })).toBe(before);
    });
  }

  test('partner logins and organization admins cannot be made from an ordinary account', async () => {
    for (const who of ['hr', 'technicalManager', 'departmentHead', 'partner'] as Who[]) {
      await notCreated(() => as[who].post(`/api/admin/partners/${partnerId}/users`, { data: { username: tag('login'), name: 'QA login', email: 'login@example.invalid', role: 'partner-admin' } }), 'login');
    }
    // 'partner' is a Partner User: only a Partner Admin adds their colleagues.
    await notCreated(() => as.partner.post('/api/partner/team', { data: { username: tag('login'), name: 'QA login', email: 'login@example.invalid', role: 'partner-user' } }), 'login');
    for (const who of Object.keys(ROLE) as Who[]) expect((await as[who].post('/api/platform/organizations', { data: {} })).status(), who).toBe(401);
  });

  test('Technical Manager: only TMS roles and departments, and never one with admin access', async () => {
    const add = (data: Record<string, unknown>) => as.technicalManager.post('/api/tms/users', { data: { username: tag('tms_new'), password: 'Joined@12345', name: 'QA tms', role: 'technician', department: 'AI', ...data } });
    for (const data of [{ role: 'admin' }, { role: 'partner-user' }, { department: team.name }]) {
      expect((await add(data)).status()).toBe(400);
      expect(await findNew('tms_new')).toBeUndefined();
    }
    const technician = (await db.Role.findOne({ where: { key: 'technician', organization_id: NANTA_ORG_ID } as never }))!;
    const flag = async (isPrivileged: boolean) => expect((await as.superadmin.patch(`/api/admin/roles/${technician.get('id')}`, { data: { isPrivileged, permissions: technician.get('permissions') } })).status()).toBe(200);
    await flag(true);
    try {
      await notCreated(() => add({}), 'tms_new', 'Only an Admin can give this role');
    } finally {
      await flag(false);
    }
    const made = await add({});
    expect(made.status(), await text(made)).toBe(201);
    created.users.push((await made.json()).id);
  });

  test('a manager who re-creates a deleted department does not bring its managers back; an admin does', async () => {
    for (const [who, managerIds] of [['manager', []], ['admin', [users.manager.id]]] as [Who, string[]][]) {
      const row = await db.Department.create({ name: tag(`Closed_${who}`), status: 'active', managerIds: [users.manager.id] } as never);
      const departmentId = row.get('id') as string;
      created.departments.push(departmentId);
      await row.destroy();
      const res = await as[who].post('/api/admin/departments', { data: { name: tag(`Closed_${who}`), managerIds: [users.manager.id] } });
      expect(res.status(), await text(res)).toBe(201);
      expect((await res.json()).id).toBe(departmentId);
      expect((await departmentRow(departmentId)).managerIds).toEqual(managerIds);
    }
    const fresh = await as.manager.post('/api/admin/departments', { data: { name: tag('Fresh'), managerIds: [users.manager.id] } });
    expect(fresh.status()).toBe(201);
    const { id } = await fresh.json();
    created.departments.push(id);
    expect((await departmentRow(id)).managerIds).toEqual([]);
  });

  test('HR still creates ordinary employees, with the role asked for', async () => {
    for (const [name, role, key] of [['joiner', plainRole.key, plainRole.key], ['joinerDefault', '', 'user']]) {
      const res = await hire(as.hr, name, { role, isDepartmentManager: false });
      expect(res.status(), await text(res)).toBe(201);
      const row = (await findNew(name))!;
      created.users.push(row.id as string);
      expect(await roleRow(row.roleId as string)).toMatchObject({ key });
      expect(row).toMatchObject({ status: 'active', departmentId: elsewhere.id });
    }
    expect((await departmentRow(elsewhere.id)).managerIds).toEqual([]);
  });

  test('admins still create a department manager from HR Employees; an admin role is refused, not replaced', async () => {
    for (const who of ADMINS) {
      const res = await hire(as[who], `head_${who}`, { isDepartmentManager: true });
      expect(res.status(), await text(res)).toBe(201);
      const { id } = await res.json();
      created.users.push(id);
      expect((await departmentRow(elsewhere.id)).managerIds).toContain(id);
      expect((await as[who].patch(`/api/admin/departments/${elsewhere.id}`, { data: { managerIds: [] } })).status()).toBe(200);
      expect((await hire(as[who], `notadmin_${who}`, { role: 'admin' })).status()).toBe(400);
      expect(await findNew(`notadmin_${who}`)).toBeUndefined();
    }
  });

  test('the HR form offers a department manager and partner roles to admins only', async ({ browser }) => {
    for (const [who, offered] of [['hr', false], ['admin', true]] as [Who, boolean][]) {
      const roles = (await (await as[who].get('/api/hr/roles')).json()) as { key: string }[];
      expect(roles.some((r) => r.key.startsWith('partner-')), who).toBe(offered);
      const context = await browser.newContext({ baseURL, storageState: await as[who].storageState() });
      const page = await context.newPage();
      await page.goto('/hr/employees');
      await page.getByRole('button', { name: 'New Employee' }).click();
      await expect(page.getByText('Temporary Password')).toBeVisible();
      await expect(page.getByText('Make this person a manager of the selected department')).toHaveCount(offered ? 1 : 0);
      await context.close();
    }
  });
});

test('the rules themselves refuse, not only the door in front of them', async () => {
  const says = async (send: Promise<APIResponse>, message: string) => {
    const res = await send;
    expect(await text(res)).toContain(message);
    expect(res.status()).toBe(403);
  };
  await says(as.hr.patch(`/api/hr/employees/${users.teamAdmin.id}`, { data: { name: 'x', email: 'taken@example.invalid' } }), 'Only an Admin can change the email or role of this account');
  await says(as.hr.patch(`/api/hr/employees/${users.staff.id}`, { data: { name: 'x', role: 'partner-user' } }), 'Only an Admin can give this role');
  await says(as.hr.patch(`/api/hr/employees/${users.hr.id}`, { data: { name: 'x', role: 'accounts' } }), 'You cannot change your own role');
  await says(as.technicalManager.patch(`/api/tms/users/${users.tmsAdmin.id}`, { data: { password: 'Taken@12345' } }), 'Only an Admin can change this account');
  for (const name of ['technicalManager', 'tmsOtherManager']) {
    for (const data of [{ password: 'Taken@12345' }, { email: 'taken@example.invalid' }, { role: 'engineer' }, { status: 'inactive' }]) {
      const before = await userRow(name);
      await says(as.technicalManager.patch(`/api/tms/users/${users[name].id}`, { data }), 'Only an Admin can change the password, role, email or status');
      expect(await userRow(name)).toEqual(before);
    }
  }
  await says(as.technicalManager.patch(`/api/tms/users/${users.tmsEngineer.id}`, { data: { role: 'admin' } }), 'Only an Admin can give this role');
  await says(resend(as.manager, users.teamAdmin.id), 'Only an Admin can reset an Admin or Manager account');
  await says(resend(as.manager, users.manager.id), 'Ask an Admin to reset your own account');
  await says(resend(as.manager, users.outsider.id), 'outside your department');
  for (const who of ['manager', 'hr', 'departmentHead'] as Who[]) {
    await says(exit(as[who], users.teamAdmin.id), 'Only an Admin can exit this account');
    await says(remove(as[who], users.teamAdmin.id), 'Only an Admin can exit this account');
    await says(exit(as[who], users[who].id), 'You cannot exit your own account');
  }
});

test('admin: Super Admin accounts stay out of reach, and only a Super Admin deletes', async () => {
  const api = as.admin;
  await refused(() => resend(api, users.teamSuperadmin.id), () => userRow('teamSuperadmin'), 'reset');
  await refused(() => api.patch(`/api/tms/users/${users.tmsSuperadmin.id}`, { data: { password: 'Taken@12345' } }), () => userRow('tmsSuperadmin'), 'TMS');
  await refused(() => api.patch(`/api/hr/employees/${users.teamSuperadmin.id}`, { data: { name: 'x', email: 'taken@example.invalid' } }), () => userRow('teamSuperadmin'), 'HR');
  await refused(() => exit(api, users.teamSuperadmin.id), () => userRow('teamSuperadmin'), 'exit', 'Only a Super Admin can exit a Super Admin');
  await refused(() => remove(api, users.teamSuperadmin.id), () => userRow('teamSuperadmin'), 'delete');
  for (const path of [`/api/admin/users/${users.staff.id}`, `/api/admin/roles/${plainRole.id}`, `/api/admin/departments/${elsewhere.id}`, `/api/admin/quotations/${NO_USER}`, `/api/admin/products/${NO_USER}`]) {
    expect((await api.delete(path)).status(), path).toBe(403);
  }
});

test('Admin screens and exports: closed to everyone without admin access, open to managers and admins', async () => {
  const paths = ['/api/admin/quotations/export.csv', '/api/admin/quotations/export.xlsx', '/api/admin/products/export.csv', '/api/admin/products/export.xlsx', '/api/admin/modules', '/api/search?q=QA', '/api/admin/departments', '/api/admin/settings'];
  for (const path of paths) {
    for (const who of Object.keys(ROLE) as Who[]) {
      const res = await as[who].get(path);
      const allowed = ['manager', ...ADMINS].includes(who);
      if (allowed) expect(res.status(), `${who} ${path}`).toBe(200);
      else expect([401, 403], `${who} ${path}`).toContain(res.status());
    }
  }
});

test('quotation exports and search show a manager only their own departments', async () => {
  const numbers = { mine: `QA-MINE-${RUN}`, other: `QA-OTHER-${RUN}` };
  for (const [quotation_number, name] of [[numbers.mine, 'staff'], [numbers.other, 'outsider']]) {
    const row = await db.Quotation.create({ quotation_number, client_name: `QA client ${RUN}`, client_company: `QA client ${RUN}`, created_by: users[name].id } as never);
    created.quotations.push(row.get('id') as string);
  }
  for (const who of ['manager', ...ADMINS] as Who[]) {
    const csv = await (await as[who].get('/api/admin/quotations/export.csv')).text();
    const found = await (await as[who].get(`/api/search?q=${RUN}`)).text();
    for (const list of [csv, found]) {
      expect(list, who).toContain(numbers.mine);
      expect(list.includes(numbers.other), who).toBe(who !== 'manager');
    }
  }
});

test('a deactivated admin is shut out at once, with a sign-in that has not expired', async () => {
  const api = await signIn('leaver');
  const calls: [string, () => Promise<APIResponse>][] = [
    ...['/api/admin/users', '/api/admin/roles', '/api/admin/departments', '/api/admin/settings', '/api/admin/audit-log', '/api/admin/modules', '/api/admin/products/export.csv', '/api/admin/quotations/export.csv', '/api/search?q=QA'].map(
      (path): [string, () => Promise<APIResponse>] => [path, () => api.get(path)]
    ),
    ['edit a role', () => api.patch(`/api/admin/roles/${plainRole.id}`, { data: { description: 'taken' } })],
    ['edit a department', () => api.patch(`/api/admin/departments/${elsewhere.id}`, { data: { description: 'taken' } })],
    ['reset a password', () => resend(api, users.staff.id)]
  ];
  expect((await api.get('/api/admin/users')).status()).toBe(200);
  await db.User.update({ status: 'inactive' } as never, { where: { id: users.leaver.id } as never });
  const read = async () => [await roleRow(plainRole.id), await departmentRow(elsewhere.id), await userRow('staff')];
  const before = await read();
  // The live check may use an answer up to a few seconds old.
  await expect.poll(async () => (await api.get('/api/admin/users')).status(), { timeout: 45_000 }).toBeGreaterThanOrEqual(401);
  for (const [what, send] of calls) expect([401, 403], what).toContain((await send()).status());
  expect(await read()).toEqual(before);
  await api.dispose();
});

test.describe('normal work still passes', () => {
  for (const who of ADMINS) {
    test(`${who}: creates, edits and clones a role, and changes who manages a department`, async () => {
      const made = await as[who].post('/api/admin/roles', { data: { label: tag(`made_${who}`), permissions: {} } });
      expect(made.ok(), await text(made)).toBe(true);
      const role = await made.json();
      created.roles.push(role.id);
      const edited = await as[who].patch(`/api/admin/roles/${role.id}`, { data: { description: 'edited', permissions: { viewAllDepartments: true, modules: {} } } });
      expect(edited.status(), await text(edited)).toBe(200);
      expect(await roleRow(role.id)).toMatchObject({ description: 'edited', permissions: { viewAllDepartments: true } });
      const cloned = await as[who].post(`/api/admin/roles/${role.id}/clone`, { data: { label: tag(`cloned_${who}`) } });
      expect(cloned.ok(), await text(cloned)).toBe(true);
      created.roles.push((await cloned.json()).id);

      for (const managerIds of [[users.outsider.id], []]) {
        expect((await as[who].patch(`/api/admin/departments/${elsewhere.id}`, { data: { managerIds } })).status()).toBe(200);
        expect((await departmentRow(elsewhere.id)).managerIds).toEqual(managerIds);
      }
    });

    test(`${who}: edits protected accounts from TMS Users and HR Employees`, async () => {
      const tms = await as[who].patch(`/api/tms/users/${users.tmsManager.id}`, { data: { email: `${who}.tms@example.invalid` } });
      expect(tms.status(), await text(tms)).toBe(200);
      const hr = await as[who].patch(`/api/hr/employees/${users.teamManager.id}`, { data: { name: 'QA teamManager', email: `${who}.hr@example.invalid` } });
      expect(hr.status(), await text(hr)).toBe(200);
      expect(await userRow('tmsManager')).toMatchObject({ email: `${who}.tms@example.invalid` });
      expect(await userRow('teamManager')).toMatchObject({ email: `${who}.hr@example.invalid` });
    });

    test(`${who}: resets a manager's password`, async () => {
      const before = await userRow('teamManager');
      const res = await resend(as[who], users.teamManager.id);
      expect(res.status()).toBe(200);
      expect((await userRow('teamManager')).passwordHash).not.toBe(before.passwordHash);
    });
  }

  test('manager: edits the other fields of a department, with the manager list sent back unchanged', async () => {
    const before = await departmentRow(team.id);
    const res = await as.manager.patch(`/api/admin/departments/${team.id}`, { data: { description: 'by the manager', managerIds: before.managerIds } });
    expect(res.status(), await text(res)).toBe(200);
    expect(await departmentRow(team.id)).toMatchObject({ description: 'by the manager', managerIds: before.managerIds });
    expect((await as.manager.get('/api/admin/roles')).status()).toBe(200);
  });

  test('manager: saves an ordinary setting, and resets an ordinary user in their department', async () => {
    const config = await (await as.manager.get('/api/admin/settings')).json();
    const [key, value] = Object.entries(config).find(([k, v]) => typeof v === 'number' && !/^updated/.test(k)) as [string, number];
    expect((await as.manager.patch('/api/admin/settings', { data: { [key]: value + 1 } })).status()).toBe(200);
    expect((await (await as.manager.get('/api/admin/settings')).json())[key]).toBe(value + 1);
    expect((await as.manager.patch('/api/admin/settings', { data: { [key]: value } })).status()).toBe(200);

    const before = await userRow('staffToReset');
    expect((await resend(as.manager, users.staffToReset.id)).status()).toBe(200);
    expect((await userRow('staffToReset')).passwordHash).not.toBe(before.passwordHash);
  });

  test('HR: edits an ordinary employee in full, the other fields of a protected one, and their own profile', async () => {
    const full = { name: 'QA renamed', phone: '9000000001', email: 'renamed@example.invalid', designation: 'Executive' };
    const res = await as.hr.patch(`/api/hr/employees/${users.staff.id}`, { data: { ...full, role: plainRole.key } });
    expect(res.status(), await text(res)).toBe(200);
    expect(await userRow('staff')).toMatchObject({ ...full, roleId: plainRole.id });

    for (const name of ['teamAdmin', 'hr']) {
      const { email } = users[name];
      const role = name === 'hr' ? 'hr' : 'admin';
      const edit = await as.hr.patch(`/api/hr/employees/${users[name].id}`, { data: { name: `QA ${name}`, phone: '9000000002', email, role } });
      expect(edit.status(), await text(edit)).toBe(200);
      expect(await userRow(name)).toMatchObject({ phone: '9000000002', email });
    }
  });

  test('Technical Manager: edits an ordinary TMS user in full, and their own phone', async () => {
    const before = await userRow('tmsEngineer');
    const res = await as.technicalManager.patch(`/api/tms/users/${users.tmsEngineer.id}`, { data: { email: 'eng@example.invalid', password: 'Changed@12345', role: 'technician', phone: '9000000003' } });
    expect(res.status(), await text(res)).toBe(200);
    const after = await userRow('tmsEngineer');
    expect(after).toMatchObject({ email: 'eng@example.invalid', phone: '9000000003' });
    expect(after.passwordHash).not.toBe(before.passwordHash);
    expect(after.roleId).not.toBe(before.roleId);
    expect((await as.technicalManager.patch(`/api/tms/users/${users.technicalManager.id}`, { data: { phone: '9000000004' } })).status()).toBe(200);
  });

  for (const [who, name] of [['departmentHead', 'staffToExit'], ['hr', 'staffToExitHr']] as [Who, string][]) {
    test(`${who}: exits and then deletes an ordinary employee`, async () => {
      const left = await exit(as[who], users[name].id);
      expect(left.status(), await text(left)).toBe(200);
      expect(await userRow(name)).toMatchObject({ status: 'inactive' });
      const deleted = await remove(as[who], users[name].id);
      expect(deleted.status(), await text(deleted)).toBe(200);
      expect(await db.User.findByPk(users[name].id)).toBeNull();
    });
  }

  test('admin exits a manager; superadmin exits another Super Admin, but never the last active one', async () => {
    const manager = await exit(as.admin, users.tmsManager.id);
    expect(manager.status(), await text(manager)).toBe(200);
    for (const name of ['teamSuperadmin', 'tmsSuperadmin']) {
      const res = await exit(as.superadmin, users[name].id);
      expect(res.status(), await text(res)).toBe(200);
      expect(await userRow(name)).toMatchObject({ status: 'inactive' });
    }
    // Only when no other Super Admin is active here: otherwise it would succeed.
    const roleId = (await db.Role.findOne({ where: { key: 'superadmin', organization_id: NANTA_ORG_ID } as never }))!.get('id');
    const active = await db.User.count({ where: { roleId, status: 'active' } as never });
    test.info().annotations.push({ type: 'last Super Admin case', description: active === 1 ? 'checked' : `skipped, ${active} active` });
    if (active === 1) await refused(() => exit(as.superadmin, users.superadmin.id), () => userRow('superadmin'), 'last one', 'The last active Super Admin cannot be exited');
  });
});
