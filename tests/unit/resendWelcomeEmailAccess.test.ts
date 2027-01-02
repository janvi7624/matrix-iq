import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// This route resets a password, emails it and returns it, so it must refuse
// everyone PATCH /api/admin/users/[id] refuses. updateUser is the only thing
// here that changes the password or sends the email.

const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const ME = id(0);
const USERS: Record<string, { role: string; email: string }> = {
  [ME]: { role: 'manager', email: 'me@example.test' },
  [id(1)]: { role: 'user', email: 'own@example.test' },
  [id(2)]: { role: 'user', email: 'other@example.test' }, // another department
  [id(3)]: { role: 'admin', email: 'admin@example.test' },
  [id(4)]: { role: 'manager', email: 'peer@example.test' },
  [id(5)]: { role: 'superadmin', email: 'super@example.test' },
  [id(6)]: { role: 'panel', email: 'panel@example.test' }, // custom role with admin-panel access
  [id(7)]: { role: 'user', email: '' }
};

const state = vi.hoisted(() => ({ role: 'manager', orgWide: false }));
const updateUser = vi.hoisted(() => vi.fn());
const generateTempPassword = vi.hoisted(() => vi.fn(() => 'Temp1234'));
vi.mock('@/lib/viewerContext', () => ({ getViewerContext: async () => ({ userId: ME, username: 'me', name: 'Me', role: state.role, isPrivileged: true, partnerId: '' }) }));
vi.mock('@/lib/userStore', () => ({ findUserById: async (i: string) => (USERS[i] ? { id: i, ...USERS[i] } : null), updateUser }));
vi.mock('@/lib/passwords', () => ({ generateTempPassword }));
vi.mock('@/lib/departmentScope', () => ({
  resolveDepartmentOnlyScope: async () =>
    state.orgWide
      ? { seesOrgWide: true, scopedUserIds: null, managedDepartmentNames: [] }
      : { seesOrgWide: false, scopedUserIds: Object.keys(USERS).filter((i) => i !== id(2)), managedDepartmentNames: ['Sales'] }
}));
vi.mock('@/lib/roleStore', async (original) => ({
  ...(await original<object>()),
  listActiveRoles: async () => [['superadmin', true], ['admin', true], ['manager', true], ['panel', true], ['user', false]].map(([key, isPrivileged]) => ({ key, isPrivileged }))
}));

import { POST } from '@/app/api/admin/users/[id]/resend-welcome-email/route';

const reset = (target: string) =>
  POST(new NextRequest('http://localhost/x', { method: 'POST' }), { params: Promise.resolve({ id: target }) });

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(state, { role: 'manager', orgWide: false });
  updateUser.mockImplementation(async (i: string) => ({ id: i, ...USERS[i] }));
});

async function refused(target: string, status: number) {
  const res = await reset(target);
  expect(res.status).toBe(status);
  expect(await res.json()).toEqual({ error: expect.any(String) });
  expect(generateTempPassword).not.toHaveBeenCalled();
  expect(updateUser).not.toHaveBeenCalled();
}

const MANAGER_REFUSED: [string, string, number][] = [
  ['an admin', id(3), 403],
  ['another manager', id(4), 403],
  ['a custom admin-panel role', id(6), 403],
  ['themselves', ME, 403],
  ['a superadmin (hidden)', id(5), 404]
];
it.each([...MANAGER_REFUSED, ['someone outside their department', id(2), 403] as const])('a manager cannot reset %s', (_who, target, status) => refused(target, status));

it.each(MANAGER_REFUSED)('seeing every department does not let a manager reset %s', (_who, target, status) => {
  state.orgWide = true;
  return refused(target, status);
});

it('a manager can reset an ordinary user in their own department', async () => {
  const res = await reset(id(1));
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true, email: 'own@example.test', tempPassword: 'Temp1234' });
  expect(updateUser).toHaveBeenCalledExactlyOnceWith(id(1), { password: 'Temp1234', passwordChangeInitiatedBy: 'admin', mustChangePassword: true, awaitNotifications: true });
});

it('an admin can reset anyone but a superadmin', async () => {
  Object.assign(state, { role: 'admin', orgWide: true });
  await refused(id(5), 404);
  for (const n of [1, 2, 3, 4, 6]) expect((await reset(id(n))).status).toBe(200);
  expect(updateUser).toHaveBeenCalledTimes(5);
});

it('a superadmin can reset a superadmin', async () => {
  Object.assign(state, { role: 'superadmin', orgWide: true });
  expect((await reset(id(5))).status).toBe(200);
});

it('no email address or no such user: nothing changes', async () => {
  await refused(id(7), 400);
  await refused(id(9), 404);
});
