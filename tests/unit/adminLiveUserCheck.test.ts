import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { mayReachAdminArea } from '../../lib/adminAreaAccess';

// Every /api/admin handler must check the LIVE user, not only the signed
// token: a token stays valid until it expires, even after the user was
// deactivated or logged out. Here the token is a valid superadmin's and the
// live lookup says "gone", so a handler that trusts the token (or proxy.ts)
// gets past its checks and fails this test.

const state = vi.hoisted(() => ({
  viewer: null as null | { userId: string; username: string; name: string; role: string; isPrivileged: boolean; partnerId: string },
  session: {} as Record<string, unknown>
}));
vi.mock('@/lib/viewerContext', () => ({ getViewerContext: vi.fn(async () => state.viewer) }));
vi.mock('@/lib/auth', async (original) => ({ ...(await original<object>()), getSessionFromRequest: vi.fn(async () => state.session) }));
const products = vi.hoisted(() => ({ bulkUpdatePrices: vi.fn(async () => 1), importProductsFromCsv: vi.fn(async () => ({ created: 1 })) }));
vi.mock('@/lib/productStore', async (original) => ({ ...(await original<object>()), ...products }));

/** Handlers allowed to answer without a live-user check: 'path METHOD' → why. */
const EXCEPTIONS: Record<string, string> = {};

const ROOT = join(process.cwd(), 'app/api/admin');
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
const files = readdirSync(ROOT, { recursive: true, encoding: 'utf8' }).filter((f) => /(^|[\\/])route\.ts$/.test(f)).map((f) => f.replace(/\\/g, '/'));
const ID = '11111111-1111-4111-8111-111111111111';
type Handler = (r: NextRequest, c: { params: Promise<Record<string, string>> }) => Promise<Response>;

const call = (handler: Handler, method: string, path = '/api/admin/x', body?: BodyInit) =>
  handler(new NextRequest(`http://localhost${path}`, { method, body: method === 'GET' || method === 'DELETE' ? undefined : (body ?? '{}') }), {
    params: Promise.resolve({ id: ID, type: 'leads', username: 'x', eventId: ID })
  });

beforeEach(() => {
  vi.clearAllMocks();
  state.viewer = null;
  state.session = { sub: ID, username: 'gone', role: 'superadmin', isPrivileged: true, departmentHead: true, partnerCreator: true };
});

describe('every /api/admin handler refuses a user who is no longer live', () => {
  it('finds the routes', () => expect(files.length).toBeGreaterThan(60));

  it.each(files)('%s', async (file) => {
    const route = (await import(join(ROOT, file))) as Record<string, Handler>;
    const methods = METHODS.filter((m) => typeof route[m] === 'function');
    expect(methods.length).toBeGreaterThan(0);
    for (const method of methods) {
      const name = `${file.replace(/\/route\.ts$/, '')} ${method}`;
      if (EXCEPTIONS[name]) continue;
      const res = await call(route[method], method);
      expect([401, 403], `${name} answered ${res.status} for a deactivated user`).toContain(res.status);
    }
  }, 60_000);
});

const user = (role: string, isPrivileged: boolean) => ({ userId: ID, username: role, name: role, role, isPrivileged, partnerId: '' });
const WHO = {
  superadmin: [user('superadmin', true), 200],
  admin: [user('admin', true), 200],
  manager: [user('manager', true), 200],
  'normal user': [user('user', false), 403],
  'deactivated user': [null, 401]
} as const;

describe.each(Object.keys(WHO) as (keyof typeof WHO)[])('product writes as %s', (who) => {
  const [viewer, status] = WHO[who];
  beforeEach(() => { state.viewer = viewer; });

  it('import', async () => {
    const { POST } = await import('@/app/api/admin/products/import/route');
    const form = new FormData();
    form.set('file', new File(['name\nA'], 'p.csv', { type: 'text/csv' }));
    const res = await call(POST as Handler, 'POST', '/api/admin/products/import', form);
    expect(res.status).toBe(status);
    if (status === 200) expect(products.importProductsFromCsv).toHaveBeenCalledWith('name\nA', viewer!.username);
    else expect(products.importProductsFromCsv).not.toHaveBeenCalled();
  });

  it('bulk-price', async () => {
    const { POST } = await import('@/app/api/admin/products/bulk-price/route');
    const res = await call(POST as Handler, 'POST', '/api/admin/products/bulk-price', JSON.stringify({ ids: [ID], field: 'sellingPrice', mode: 'flat', value: 5 }));
    expect(res.status).toBe(status);
    expect(products.bulkUpdatePrices).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
  });
});

// A department head is not privileged. They keep exactly the handlers proxy.ts
// opens to them: past the check here means "not 401/403 from the gate".
describe('requireAdminAreaViewer agrees with proxy.ts', () => {
  const CASES = [['/api/admin/users', 'GET'], ['/api/admin/users', 'POST'], [`/api/admin/users/${ID}`, 'PATCH'], ['/api/admin/roles', 'GET']] as const;
  it.each(CASES)('%s %s: head in, ordinary user out', async (path, method) => {
    const { requireAdminAreaViewer } = await import('@/lib/adminRouteViewer');
    state.viewer = user('user', false);
    for (const departmentHead of [true, false]) {
      state.session = { role: 'user', isPrivileged: false, departmentHead };
      const out = await requireAdminAreaViewer(new NextRequest(`http://localhost${path}`), { departmentHead: true });
      expect(!(out instanceof Response)).toBe(departmentHead);
      expect(mayReachAdminArea(path, { departmentHead }, method)).toBe(departmentHead);
    }
  });

  it('the four handlers use that option, and no other handler does', async () => {
    const { readFileSync } = await import('node:fs');
    const using = files.flatMap((f) =>
      readFileSync(join(ROOT, f), 'utf8').split(/^export async function /m).slice(1)
        .filter((h) => h.includes('departmentHead: true')).map((h) => `${f.replace(/\/route\.ts$/, '')} ${h.slice(0, h.indexOf('('))}`)
    );
    expect(using.sort()).toEqual(['roles GET', 'users GET', 'users POST', 'users/[id] PATCH']);
  });
});
