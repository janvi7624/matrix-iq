import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// What people below admin must not be able to do to roles, accounts,
// departments and settings. Every refusal must leave the stores untouched.

const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const state = vi.hoisted(() => ({
  viewer: { userId: '', role: 'manager', isPrivileged: true },
  users: {} as Record<string, { role: string; email: string; status: string; department: string; partnerId?: string }>,
  managerIds: [] as string[],
  last: false,
  departments: [] as { id: string; name: string; order: number }[],
  row: {} as Record<string, unknown>
}));
const writes = vi.hoisted(() => ({ createRole: vi.fn(), updateRole: vi.fn(), cloneRole: vi.fn(), updateUser: vi.fn(), updateDepartment: vi.fn(), reorderDepartments: vi.fn(), updateConfig: vi.fn() }));

vi.mock('@/lib/viewerContext', () => ({ getViewerContext: async () => ({ username: 'me', name: 'Me', partnerId: '', ...state.viewer }) }));
vi.mock('@/lib/roleStore', () => {
  const roles = [['superadmin', true], ['admin', true], ['manager', true], ['panel', true], ['technical-manager', false], ['team-lead', false], ['engineer', false], ['technician', false], ['partner-user', false]].map(([key, isPrivileged]) => ({ id: key, key, isPrivileged, status: 'active', permissions: { modules: {} } }));
  return {
    listRoles: async () => roles,
    listActiveRoles: async () => roles,
    findRoleById: async (i: string) => roles.find((r) => r.id === i),
    findRoleByKey: async (k: string) => roles.find((r) => r.key === k),
    createRole: writes.createRole,
    updateRole: writes.updateRole,
    cloneRole: writes.cloneRole
  };
});
vi.mock('@/lib/userStore', () => ({ findUserById: async (i: string) => (state.users[i] ? { id: i, username: i, ...state.users[i] } : undefined), updateUser: writes.updateUser, isLastTopAdmin: async () => state.last }));
vi.mock('@/lib/tmsAccess', async () => ({
  ...(await vi.importActual<object>('@/lib/tmsConstants')),
  getTmsViewer: async () => ({ username: 'me', ...state.viewer }),
  requireTmsAction: async () => true
}));
vi.mock('@/lib/departmentStore', () => ({
  isHrDepartmentName: (name: string) => /^hr\b/i.test(name.trim()),
  listDepartments: async () => state.departments,
  reorderDepartments: writes.reorderDepartments,
  findDepartmentById: async (i: string) => ({ id: i, name: 'Sales', status: 'active', managerIds: state.managerIds, managerNames: state.managerIds }),
  updateDepartment: writes.updateDepartment,
  deleteDepartment: vi.fn()
}));
vi.mock('@/lib/auditLogStore', () => ({ logAudit: vi.fn() }));
vi.mock('@/lib/tenant/configOrg', () => ({ configOrgId: async () => 'org' }));
vi.mock('@/lib/memoCache', () => ({ cached: async (_k: string, _t: number, f: () => unknown) => f(), invalidateCache: () => undefined }));
vi.mock('@/lib/db', () => ({
  db: {
    User: { findOne: async ({ where }: { where: { id?: string } }) => (where.id && state.users[where.id] ? { get: () => state.users[where.id!].partnerId ?? null } : null) },
    AppConfig: { findOne: async () => ({ get: () => state.row, update: writes.updateConfig }) }
  }
}));

import * as Roles from '@/app/api/admin/roles/route';
import * as Role from '@/app/api/admin/roles/[id]/route';
import * as Clone from '@/app/api/admin/roles/[id]/clone/route';
import * as TmsUser from '@/app/api/tms/users/[id]/route';
import * as Department from '@/app/api/admin/departments/[id]/route';
import * as Reorder from '@/app/api/admin/departments/reorder/route';
import * as Settings from '@/app/api/admin/settings/route';

type Handler = (r: NextRequest, c: { params: Promise<{ id: string }> }) => Promise<Response>;
const call = (h: unknown, body: unknown, target = '') =>
  (h as Handler)(new NextRequest('http://localhost/x', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ id: target }) });
const as = (role: string, isPrivileged = ['superadmin', 'admin', 'manager'].includes(role)) => void (state.viewer = { userId: id(0), role, isPrivileged });
const nothingWritten = () => Object.values(writes).forEach((w) => expect(w).not.toHaveBeenCalled());

beforeEach(() => {
  vi.clearAllMocks();
  Object.values(writes).forEach((w) => w.mockResolvedValue({ id: 'x', managerNames: [] }));
  const user = (role: string, partnerId?: string) => ({ role, email: `${role}@example.test`, status: 'active', department: 'AI', partnerId });
  state.users = {
    [id(0)]: user('technical-manager'), [id(1)]: user('engineer'), [id(2)]: user('technical-manager'), [id(3)]: user('superadmin'), [id(4)]: user('admin'),
    [id(5)]: user('manager'), [id(6)]: user('panel'), [id(7)]: user('partner-user', 'p'), [id(8)]: user('engineer', 'p'), [id(9)]: user('no-such-role')
  };
  state.managerIds = [id(1)];
});

describe('roles', () => {
  const WRITES: [string, () => Promise<Response>, keyof typeof writes, number][] = [
    ['create', () => call(Roles.POST, { label: 'x', isPrivileged: true, permissions: { viewAllDepartments: true } }), 'createRole', 201],
    ['edit', () => call(Role.PATCH, { permissions: { viewAllDepartments: true } }, 'manager'), 'updateRole', 200],
    ['clone', () => call(Clone.POST, { label: 'x' }, 'admin'), 'cloneRole', 201]
  ];
  describe.each(WRITES)('%s', (_name, run, store, ok) => {
    it.each(['manager', 'panel', 'engineer'])('%s: refused', async (role) => {
      as(role, role !== 'engineer');
      expect((await run()).status).toBe(403);
      nothingWritten();
    });
    it.each(['admin', 'superadmin'])('%s: works', async (role) => {
      as(role);
      expect((await run()).status).toBe(ok);
      expect(writes[store]).toHaveBeenCalledOnce();
    });
  });
  it('a manager still reads the list', async () => {
    as('manager');
    const res = await Roles.GET(new NextRequest('http://localhost/x'));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { key: string }[]).map((r) => r.key)).toContain('engineer');
  });
});

describe('PATCH /api/tms/users/[id]', () => {
  const edit = (target: string, body: unknown) => call(TmsUser.PATCH, body, target);
  const BELOW_ADMIN = ['technical-manager', 'manager', 'team-lead'];

  describe.each(BELOW_ADMIN)('as %s', (role) => {
    beforeEach(() => as(role));
    it.each([['superadmin', 3, 404], ['admin', 4, 403], ['manager', 5, 403], ['a role with admin access', 6, 403], ['a partner role', 7, 403], ['a partner account on a staff role', 8, 403], ['an unknown role', 9, 403]])(
      'nothing can change on %s, not even the name',
      async (_who, n, status) => {
        for (const body of [{ name: 'x' }, { password: 'secret1' }, { email: 'x@example.test' }, { status: 'inactive' }]) expect((await edit(id(n), body)).status).toBe(status);
        nothingWritten();
      }
    );
    it.each([['their own account', 0], ['a Technical Manager', 2]])('no sign-in change on %s', async (_who, n) => {
      for (const body of [{ password: 'secret1' }, { role: 'engineer' }, { email: 'x@example.test' }, { status: 'inactive' }, { name: 'x', password: 'secret1' }]) expect((await edit(id(n), body)).status).toBe(403);
      nothingWritten();
      // Other fields, and unchanged values sent along, are fine.
      expect((await edit(id(n), { name: 'New', phone: '1', role: 'technical-manager', email: 'technical-manager@example.test', status: 'active', password: '' })).status).toBe(200);
      expect(writes.updateUser).toHaveBeenCalledOnce();
    });
    it('an ordinary TMS user can be edited in full', async () => {
      expect((await edit(id(1), { name: 'New', role: 'technician', email: 'n@example.test', password: 'secret1', status: 'inactive' })).status).toBe(200);
      expect(writes.updateUser).toHaveBeenCalledWith(id(1), expect.objectContaining({ role: 'technician', password: 'secret1', status: 'inactive' }));
    });
    it.each(['admin', 'manager', 'panel', 'partner-user', 'superadmin'])('cannot give the role %s', async (given) => {
      expect((await edit(id(1), { role: given })).status).toBe(403);
      nothingWritten();
    });
  });

  it('admin edits anyone but a superadmin; superadmin edits all', async () => {
    as('admin');
    expect((await edit(id(3), { password: 'secret1' })).status).toBe(404);
    nothingWritten();
    for (const n of [1, 2, 4, 5, 6]) expect((await edit(id(n), { password: 'secret1' })).status).toBe(200);
    as('superadmin');
    expect((await edit(id(3), { password: 'secret1' })).status).toBe(200);
  });
});

describe('PATCH /api/admin/departments/[id]', () => {
  const edit = (body: unknown) => call(Department.PATCH, body, id(1));
  it('a manager cannot change who manages a department', async () => {
    as('manager');
    for (const managerIds of [[id(0)], [id(1), id(0)], []]) expect((await edit({ description: 'd', managerIds })).status).toBe(403);
    nothingWritten();
  });
  // HR, Accounts and Administration rights follow the name and the status.
  it.each([{ name: 'HR' }, { name: 'sales' }, { name: 'Accounts', description: 'd' }, { status: 'inactive' }])('a manager cannot send %j', async (body) => {
    as('manager');
    expect((await edit(body)).status).toBe(403);
    nothingWritten();
  });
  it('a manager edits the description; the unchanged fields are fine, and not written', async () => {
    as('manager');
    expect((await edit({ description: 'd' })).status).toBe(200);
    expect((await edit({ name: ' Sales ', description: 'd', status: 'active', managerIds: [id(1)] })).status).toBe(200);
    expect(writes.updateDepartment.mock.calls.map((c) => c[1])).toEqual([{ description: 'd' }, { description: 'd' }]);
  });
  it.each(['admin', 'superadmin'])('%s changes it', async (role) => {
    as(role);
    const body = { name: 'New', status: 'inactive', managerIds: [id(0)] };
    expect((await edit(body)).status).toBe(200);
    expect(writes.updateDepartment).toHaveBeenCalledWith(id(1), body, 'me');
  });
});

describe('POST /api/admin/departments/reorder', () => {
  const reorder = (...orderedIds: string[]) => call(Reorder.POST, { orderedIds });
  beforeEach(() => void (state.departments = [['hr', 'HR', 1], ['sales', 'Sales', 2], ['train', 'HR Training', 3]].map(([i, name, order]) => ({ id: i, name, order }) as { id: string; name: string; order: number })));
  it('a manager cannot move another HR-named department level with or above HR', async () => {
    as('manager');
    // The last two leave departments out, or name one twice.
    for (const ids of [['train', 'hr', 'sales'], ['train'], ['hr', 'train', 'hr']]) expect((await reorder(...ids)).status, ids.join()).toBe(403);
    nothingWritten();
  });
  it('a manager orders the rest; an admin orders everything', async () => {
    as('manager');
    expect((await reorder('sales', 'hr', 'train')).status).toBe(200);
    as('admin');
    expect((await reorder('train', 'hr', 'sales')).status).toBe(200);
    expect(writes.reorderDepartments).toHaveBeenCalledTimes(2);
  });
});

it('TMS Users leaves the last top admin in place', async () => {
  as('superadmin');
  state.users[id(5)] = { role: 'superadmin', email: '', status: 'active', department: 'AI' };
  state.last = true;
  for (const body of [{ role: 'engineer' }, { status: 'inactive' }]) expect((await call(TmsUser.PATCH, body, id(5))).status).toBe(400);
  nothingWritten();
  state.last = false;
  expect((await call(TmsUser.PATCH, { role: 'engineer' }, id(5))).status).toBe(200);
});

it.each(['manager', 'admin', 'superadmin'])('PATCH /api/admin/settings as %s saves only its own fields', async (role) => {
  as(role);
  const res = await call(Settings.PATCH, { website: 'w', defaultTaxPercent: '12', aiSettings: { realLeadDataApprovedProviders: ['openai'] }, organization_id: id(9), id: id(8), updatedBy: id(7), createdAt: 'x' });
  expect(res.status).toBe(200);
  expect(writes.updateConfig).toHaveBeenCalledExactlyOnceWith({ website: 'w', defaultTaxPercent: 12, updatedBy: null });
});
