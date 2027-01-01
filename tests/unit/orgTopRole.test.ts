import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { NANTA_ORG_ID } from '@/lib/tenant/organizations';
import { isTopAdmin, isTopRole } from '@/lib/orgTopRole';

// Nobody creates or grants Super Admin inside an organization; outside NANTA
// the Admin holds the top rights instead (lib/orgTopRole.ts).

const OTHER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const state = vi.hoisted(() => ({ viewer: null as unknown, existing: null as unknown, last: false }));
const store = vi.hoisted(() => ({ createUser: vi.fn(), updateUser: vi.fn(async (id: string) => ({ id })), deleteUser: vi.fn() }));
vi.mock('@/lib/userStore', () => ({
  ...store,
  findUserById: vi.fn(async () => state.existing),
  findUserByUsername: vi.fn(async () => undefined),
  isLastTopAdmin: vi.fn(async () => state.last),
  listUsers: vi.fn(async () => [])
}));
vi.mock('@/lib/viewerContext', () => ({ getViewerContext: vi.fn(async () => state.viewer) }));
vi.mock('@/lib/roleStore', () => ({
  listActiveRoles: vi.fn(async () => ['superadmin', 'admin', 'user'].map((key) => ({ key, status: 'active', isPrivileged: key !== 'user' })))
}));
vi.mock('@/lib/departmentScope', () => ({ resolveDepartmentOnlyScope: vi.fn(async () => ({ seesOrgWide: true, scopedUserIds: null, managedDepartmentNames: [] })) }));

const viewer = (role: string, top = false) => ({ userId: 'v', username: 'v', name: 'V', role, isPrivileged: true, isTopAdmin: top, partnerId: '' });
const req = (method: string, body?: unknown) =>
  new NextRequest('http://localhost/api/admin/users/u1', { method, ...(body ? { body: JSON.stringify(body) } : {}) });
const ctx = { params: Promise.resolve({ id: 'u1' }) };

beforeEach(() => {
  vi.clearAllMocks();
  state.viewer = viewer('superadmin', true);
  state.existing = { id: 'u1', role: 'user', department: '' };
  state.last = false;
});

describe('top role', () => {
  it('is Admin everywhere except NANTA, where only the Super Admin has it', () => {
    expect(isTopRole('admin', OTHER)).toBe(true);
    expect(isTopRole('admin', NANTA_ORG_ID)).toBe(false);
    expect(isTopRole('admin', undefined)).toBe(false); // an old token is NANTA's
    expect(isTopRole('superadmin', NANTA_ORG_ID)).toBe(true);
    expect(isTopRole('manager', OTHER)).toBe(false);
    expect(isTopAdmin({ role: 'admin' })).toBe(false);
    expect(isTopAdmin({ role: 'admin', isTopAdmin: true })).toBe(true);
  });
});

describe('Super Admin cannot be handed out', () => {
  it('refuses to create one, even for a Super Admin', async () => {
    const { POST } = await import('@/app/api/admin/users/route');
    const res = await POST(req('POST', { username: 'x', password: 'secret1', name: 'X', role: 'superadmin' }));
    expect(res.status).toBe(403);
    expect(store.createUser).not.toHaveBeenCalled();
  });

  it('refuses to promote anyone, but still saves the existing one', async () => {
    const { PATCH } = await import('@/app/api/admin/users/[id]/route');
    expect((await PATCH(req('PATCH', { role: 'superadmin' }), ctx)).status).toBe(403);
    expect(store.updateUser).not.toHaveBeenCalled();
    state.existing = { id: 'u1', role: 'superadmin', department: '' };
    expect((await PATCH(req('PATCH', { role: 'superadmin', name: 'Test' }), ctx)).status).toBe(200);
  });

  it('is not among the roles an admin may assign', async () => {
    const { resolveUserAdminAuthority } = await import('@/lib/userAdminScope');
    expect((await resolveUserAdminAuthority({ username: 'v', role: 'superadmin' })).assignableRoleKeys).toEqual(['admin', 'user']);
  });

  it('is refused by the store itself, whoever calls it', async () => {
    const real = await vi.importActual<typeof import('@/lib/userStore')>('@/lib/userStore');
    await expect(real.createUser({ username: 'x', password: 'secret1', name: 'X', phone: '', email: '', role: 'superadmin' })).rejects.toThrow(/can no longer be created/);
  });
});

describe('deleting accounts', () => {
  it("another organization's Admin may; NANTA's Admin may not", async () => {
    const { DELETE } = await import('@/app/api/admin/users/[id]/route');
    state.viewer = viewer('admin', false);
    expect((await DELETE(req('DELETE'), ctx)).status).toBe(403);
    state.viewer = viewer('admin', true);
    expect((await DELETE(req('DELETE'), ctx)).status).toBe(200);
    expect(store.deleteUser).toHaveBeenCalledTimes(1);
  });

  it('the only top admin cannot be deleted, demoted or deactivated', async () => {
    const { DELETE, PATCH } = await import('@/app/api/admin/users/[id]/route');
    state.viewer = viewer('admin', true);
    state.existing = { id: 'u1', role: 'admin', department: '' };
    state.last = true;
    expect((await DELETE(req('DELETE'), ctx)).status).toBe(400);
    expect((await PATCH(req('PATCH', { role: 'user' }), ctx)).status).toBe(400);
    expect((await PATCH(req('PATCH', { status: 'inactive' }), ctx)).status).toBe(400);
    expect(store.updateUser).not.toHaveBeenCalled();
  });
});
