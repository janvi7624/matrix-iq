import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// HR Employees (edit) and Employee Exit (commit, delete): what someone below
// admin must not be able to do to a protected account or to their own. The
// store functions below are the only things these routes write or email
// through, so a refusal must leave every one of them uncalled.

const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
type User = { role: string; email: string; status: string; name: string; partnerId?: string };
const state = vi.hoisted(() => ({
  viewer: { userId: '', role: 'hr', isPrivileged: false },
  users: {} as Record<string, { role: string; email: string; status: string; name: string; partnerId?: string }>,
  orgWide: false
}));
const writes = vi.hoisted(() => ({ createUser: vi.fn(), updateDepartment: vi.fn(), updateUser: vi.fn(), deleteUser: vi.fn(), reassignEmployeeWork: vi.fn(), logAudit: vi.fn(), sendEmail: vi.fn(), notifyUsers: vi.fn() }));

vi.mock('@/lib/viewerContext', () => ({ getViewerContext: async () => ({ username: state.viewer.userId, name: 'Me', partnerId: '', ...state.viewer }) }));
vi.mock('@/lib/hrAccess', () => ({ requireHrModule: async () => true, isHrManager: async () => true }));
vi.mock('@/lib/departmentScope', () => ({ resolveDepartmentOnlyScope: async () => ({ seesOrgWide: state.orgWide, scopedUserIds: state.orgWide ? null : Object.keys(state.users) }) }));
vi.mock('@/lib/roleStore', () => {
  const roles = [['superadmin', true], ['admin', true], ['manager', true], ['panel', true], ['hr', false], ['engineer', false], ['technician', false], ['partner-user', false], ['partner-admin', false]].map(([key, isPrivileged]) => ({ id: key, key, isPrivileged, status: 'active', permissions: {} }));
  return { listRoles: async () => roles, listActiveRoles: async () => roles, findRoleByKey: async (k: string) => roles.find((r) => r.key === k) };
});
vi.mock('@/lib/userStore', () => ({
  findUserById: async (i: string) => (state.users[i] ? { id: i, username: i, department: 'Sales', ...state.users[i] } : undefined),
  isLastTopAdmin: async () => false,
  findUserByUsername: async () => null,
  createUser: writes.createUser,
  updateUser: writes.updateUser,
  deleteUser: writes.deleteUser
}));
vi.mock('@/lib/employeeExitStore', () => ({
  ReassignmentValidationError: class extends Error {},
  listActiveEmployeesExcept: async () => [{ id: id(1) }, { id: id(2) }],
  reassignEmployeeWork: writes.reassignEmployeeWork,
  getAssignedWorkSummary: async () => ({}),
  openItemCount: () => 0
}));
vi.mock('@/lib/departmentStore', () => ({ findDepartmentById: async (i: string) => ({ id: i, name: 'Sales', managerIds: ['old'] }), updateDepartment: writes.updateDepartment }));
vi.mock('@/lib/auditLogStore', () => ({ logAudit: writes.logAudit }));
vi.mock('@/lib/email/emailService', () => ({ sendEmail: writes.sendEmail }));
vi.mock('@/lib/notificationStore', () => ({ notifyUsers: writes.notifyUsers }));
vi.mock('@/lib/db', () => ({
  db: {
    User: {
      findOne: async ({ where }: { where: { id: string } }) => {
        const u = state.users[where.id];
        return u ? { get: (k: string) => (k === 'roleId' ? u.role : (u.partnerId ?? null)) } : null;
      },
      count: async ({ where }: { where: { roleId: string; status: string; id: Record<symbol, string> } }) => {
        const not = where.id[Object.getOwnPropertySymbols(where.id)[0]];
        return Object.entries(state.users).filter(([i, u]) => i !== not && u.role === where.roleId && u.status === where.status).length;
      }
    }
  }
}));

import * as Employees from '@/app/api/hr/employees/route';
import * as Employee from '@/app/api/hr/employees/[id]/route';
import * as Commit from '@/app/api/employee-exit/[userId]/commit/route';
import * as Exit from '@/app/api/employee-exit/[userId]/route';

const req = (body?: unknown) => new NextRequest('http://localhost/x', { method: 'POST', body: body ? JSON.stringify(body) : undefined });
const edit = (n: number, body: object) => Employee.PATCH(req({ name: 'Name', ...body }), { params: Promise.resolve({ id: id(n) }) });
const create = (body: object) => Employees.POST(req({ username: 'new', password: 'secret1', name: 'New', departmentId: 'd1', ...body }));
const WORK = { reassignments: { projects: [{ id: 'p1', newOwnerId: id(1) }], tasks: [], leads: [], quotations: [] } };
const commit = (n: number) => Commit.POST(req(WORK), { params: Promise.resolve({ userId: id(n) }) });
const remove = (n: number) => Exit.DELETE(req(), { params: Promise.resolve({ userId: id(n) }) });
const as = (role: string, n = 0) => {
  state.viewer = { userId: id(n), role, isPrivileged: ['superadmin', 'admin', 'manager'].includes(role) };
  state.orgWide = role === 'superadmin' || role === 'admin';
};
const errorOf = async (r: Response) => ((await r.json()) as { error: string }).error;
const nothingHappened = () => Object.values(writes).forEach((w) => expect(w).not.toHaveBeenCalled());
const inactive = (n: number) => void (state.users[id(n)].status = 'inactive');

const PROTECTED: [string, number][] = [['an admin', 4], ['a manager', 5], ['a role with admin access', 6], ['a partner role', 7], ['a partner account on a staff role', 8], ['an unknown role', 9]];

beforeEach(() => {
  vi.clearAllMocks();
  Object.values(writes).forEach((w) => w.mockResolvedValue({ id: 'x', reassignedCounts: {}, employeeStatus: 'inactive' }));
  const user = (role: string, partnerId?: string): User => ({ role, email: `${role}@example.test`, status: 'active', name: role, partnerId });
  state.users = {
    [id(0)]: user('hr'), [id(1)]: user('engineer'), [id(2)]: user('hr'), [id(3)]: user('superadmin'), [id(4)]: user('admin'),
    [id(5)]: user('manager'), [id(6)]: user('panel'), [id(7)]: user('partner-user', 'p'), [id(8)]: user('engineer', 'p'), [id(9)]: user('no-such-role')
  };
});

describe('POST /api/hr/employees', () => {
  describe.each(['hr', 'panel'])('as %s', (role) => {
    beforeEach(() => as(role));

    it.each(['partner-user', 'partner-admin', 'admin', 'manager', 'panel', 'superadmin', 'no-such-role'])('refuses the role %s before any account exists', async (given) => {
      const res = await create({ role: given });
      expect(res.status).toBe(403);
      expect(await errorOf(res)).toBe('Only an Admin can give this role');
      nothingHappened();
    });
    it('refuses a new department manager before any account exists', async () => {
      const res = await create({ role: 'engineer', isDepartmentManager: true });
      expect(res.status).toBe(403);
      expect(await errorOf(res)).toContain('department manager');
      nothingHappened();
    });
    it.each([['engineer', 'engineer'], ['', 'user'], [undefined, 'user']])('role %s creates an ordinary %s', async (given, made) => {
      expect((await create({ role: given, isDepartmentManager: false })).status).toBe(201);
      expect(writes.createUser).toHaveBeenCalledWith(expect.objectContaining({ username: 'new', role: made, department: 'Sales' }));
      expect(writes.updateDepartment).not.toHaveBeenCalled();
    });
  });

  it.each(['admin', 'superadmin'])('%s adds a department manager and gives a partner role; an admin role is refused, not replaced', async (role) => {
    as(role);
    expect((await create({ role: 'partner-user', isDepartmentManager: true })).status).toBe(201);
    expect(writes.updateDepartment).toHaveBeenCalledWith('d1', { managerIds: ['old', 'x'] }, expect.anything());
    vi.clearAllMocks();
    expect((await create({ role: 'admin' })).status).toBe(400);
    nothingHappened();
  });
});

describe('PATCH /api/hr/employees/[id]', () => {
  describe.each(['hr', 'manager'])('as %s', (role) => {
    beforeEach(() => as(role));

    it.each(PROTECTED)('the email and role of %s cannot change', async (_who, n) => {
      for (const body of [{ email: 'x@example.test' }, { email: '' }, { role: 'technician' }, { phone: '1', email: 'x@example.test' }]) {
        const res = await edit(n, body);
        expect(res.status).toBe(403);
        expect(await errorOf(res)).toBe('Only an Admin can change the email or role of this account');
      }
      nothingHappened();
    });
    it.each(PROTECTED)('the other fields of %s can, with email and role sent unchanged', async (_who, n) => {
      const { email, role: current } = state.users[id(n)];
      expect((await edit(n, { name: 'New', phone: '1', employeeId: 'E1', designation: 'D', email, role: current })).status).toBe(200);
      expect(writes.updateUser).toHaveBeenCalledWith(id(n), expect.objectContaining({ name: 'New', phone: '1', employeeId: 'E1', designation: 'D', email }));
    });
    it('a superadmin is not found', async () => {
      expect((await edit(3, { name: 'New' })).status).toBe(404);
      nothingHappened();
    });
    it.each(['partner-user', 'partner-admin', 'admin', 'manager', 'panel', 'superadmin'])('nobody can be given the role %s', async (given) => {
      const res = await edit(1, { role: given });
      expect(res.status).toBe(403);
      expect(await errorOf(res)).toBe('Only an Admin can give this role');
      nothingHappened();
    });
    it('an ordinary employee is edited in full', async () => {
      expect((await edit(1, { role: 'technician', email: 'n@example.test' })).status).toBe(200);
      expect(writes.updateUser).toHaveBeenCalledWith(id(1), expect.objectContaining({ role: 'technician', email: 'n@example.test' }));
    });
  });

  it('nobody below admin changes their own role; the rest of their profile is fine', async () => {
    as('hr');
    const res = await edit(0, { role: 'engineer' });
    expect(res.status).toBe(403);
    expect(await errorOf(res)).toBe('You cannot change your own role');
    nothingHappened();
    expect((await edit(0, { role: 'hr', phone: '1' })).status).toBe(200);
  });

  it.each(['admin', 'superadmin'])('%s works as before', async (role) => {
    as(role);
    for (const [, n] of PROTECTED) expect((await edit(n, { email: 'x@example.test', role: 'technician' })).status).toBe(200);
    expect(writes.updateUser).toHaveBeenCalledTimes(PROTECTED.length);
  });
});

describe('Employee Exit', () => {
  describe.each(['hr', 'manager', 'engineer'])('department head with the role %s', (role) => {
    beforeEach(() => as(role));

    it.each(PROTECTED)('cannot exit or delete %s', async (_who, n) => {
      const exited = await commit(n);
      expect(exited.status).toBe(403);
      expect(await errorOf(exited)).toBe('Only an Admin can exit this account');
      inactive(n);
      expect((await remove(n)).status).toBe(403);
      nothingHappened();
    });
    it('cannot exit or delete a superadmin', async () => {
      const res = await commit(3);
      expect(res.status).toBe(403);
      expect(await errorOf(res)).toBe('Only a Super Admin can exit a Super Admin');
      inactive(3);
      expect((await remove(3)).status).toBe(403);
      nothingHappened();
    });
    it('cannot exit or delete themselves', async () => {
      const res = await commit(0);
      expect(res.status).toBe(403);
      expect(await errorOf(res)).toBe('You cannot exit your own account');
      inactive(0);
      expect((await remove(0)).status).toBe(400);
      nothingHappened();
    });
    it('exits and then deletes an ordinary employee', async () => {
      expect((await commit(2)).status).toBe(200);
      expect(writes.reassignEmployeeWork).toHaveBeenCalledWith(expect.objectContaining({ exitingUserId: id(2), setInactive: true, projects: WORK.reassignments.projects }));
      inactive(2);
      expect((await remove(2)).status).toBe(200);
      expect(writes.deleteUser).toHaveBeenCalledWith(id(2));
    });
  });

  it('an admin exits and deletes any protected account except a superadmin', async () => {
    as('admin');
    expect((await commit(3)).status).toBe(403);
    nothingHappened();
    for (const [, n] of PROTECTED) {
      expect((await commit(n)).status).toBe(200);
      inactive(n);
      expect((await remove(n)).status).toBe(200);
    }
  });

  it('a superadmin exits another superadmin, but never the last active one', async () => {
    as('superadmin', 3);
    state.users[id(2)] = { ...state.users[id(3)] };
    expect((await commit(2)).status).toBe(200);
    expect(writes.reassignEmployeeWork).toHaveBeenCalledOnce();
    vi.clearAllMocks();
    inactive(2); // an exited superadmin does not count
    const res = await commit(3);
    expect(res.status).toBe(403);
    expect(await errorOf(res)).toBe('The last active Super Admin cannot be exited');
    nothingHappened();
  });
});
