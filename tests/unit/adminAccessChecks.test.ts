import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { inspect } from 'node:util';

// /api/admin routes that used to trust proxy.ts alone (a signed token that
// stays valid for a deactivated / logged-out user until it expires) now
// re-check the live viewer, and quotation exports + global search are
// limited to the viewer's visibility scope.

type Viewer = { userId: string; username: string; name: string; role: string; isPrivileged: boolean; partnerId: string } | null;
const VIEWERS: Record<string, Viewer> = {
  superadmin: { userId: 'u-sa', username: 'sa', name: 'SA', role: 'superadmin', isPrivileged: true, partnerId: '' },
  admin: { userId: 'u-ad', username: 'ad', name: 'AD', role: 'admin', isPrivileged: true, partnerId: '' },
  managerWithDept: { userId: 'u-md', username: 'md', name: 'MD', role: 'manager', isPrivileged: true, partnerId: '' },
  managerNoDept: { userId: 'u-mn', username: 'mn', name: 'MN', role: 'manager', isPrivileged: true, partnerId: '' },
  user: { userId: 'u-us', username: 'us', name: 'US', role: 'user', isPrivileged: false, partnerId: '' },
  deactivated: null // getViewerContext returns null for inactive users / stale session epoch
};
// What resolveVisibilityScope would answer for each (viewAllDepartments only for superadmin/admin).
const SCOPES: Record<string, { seesOrgWide: boolean; scopedUserIds: string[] | null }> = {
  sa: { seesOrgWide: true, scopedUserIds: null },
  ad: { seesOrgWide: true, scopedUserIds: null },
  md: { seesOrgWide: false, scopedUserIds: ['u-md', 'u-team1', 'u-team2'] },
  mn: { seesOrgWide: false, scopedUserIds: ['u-mn'] },
  us: { seesOrgWide: false, scopedUserIds: ['u-us'] }
};

const state = vi.hoisted(() => ({ viewer: null as unknown }));
vi.mock('@/lib/viewerContext', () => ({ getViewerContext: vi.fn(async () => state.viewer) }));

const quotationStore = vi.hoisted(() => ({
  buildQuotationsCsv: vi.fn(async () => 'csv'),
  searchQuotations: vi.fn(async () => []),
  deleteQuotation: vi.fn(async () => true)
}));
vi.mock('@/lib/quotationStore', () => quotationStore);
const productStore = vi.hoisted(() => ({
  buildProductsCsv: vi.fn(async () => 'csv'),
  listProducts: vi.fn(async () => []),
  findProductById: vi.fn(async () => ({ id: 'p1' })),
  updateProduct: vi.fn(async (id: string, patch: object) => ({ id, ...patch })),
  deleteProduct: vi.fn(async () => true)
}));
vi.mock('@/lib/productStore', () => productStore);
vi.mock('@/lib/quotationXlsx', () => ({ buildQuotationsXlsxBuffer: vi.fn(async () => Buffer.from('x')) }));
vi.mock('@/lib/productXlsx', () => ({ buildProductsXlsxBuffer: vi.fn(async () => Buffer.from('x')) }));
vi.mock('@/lib/safeOrgBranding', () => ({ safeCurrentOrgBranding: vi.fn(async () => null) }));
vi.mock('@/lib/moduleConfigStore', () => ({ listModuleConfigs: vi.fn(async () => []), listEntitledModuleConfigs: vi.fn(async () => []) }));
const others = vi.hoisted(() => ({
  listLight: vi.fn(async () => []),
  leadList: vi.fn(async () => []),
  visitList: vi.fn(async () => [])
}));
vi.mock('@/lib/projectStore', () => ({ projectStore: { listLight: others.listLight } }));
vi.mock('@/lib/leadStore', () => ({ leadStore: { list: others.leadList } }));
vi.mock('@/lib/siteVisitStore', () => ({ siteVisitStore: { list: others.visitList } }));

const req = (url: string, method = 'GET', body?: unknown) =>
  new NextRequest(`http://localhost${url}`, { method, ...(body ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => vi.clearAllMocks());

const ROLES = Object.keys(VIEWERS);
// Expected status per role for "privileged may reach /api/admin" routes, and for superadmin-only DELETEs.
const PRIVILEGED_STATUS: Record<string, number> = { superadmin: 200, admin: 200, managerWithDept: 200, managerNoDept: 200, user: 403, deactivated: 401 };
const DELETE_STATUS: Record<string, number> = { superadmin: 200, admin: 403, managerWithDept: 403, managerNoDept: 403, user: 403, deactivated: 401 };

describe.each(ROLES)('role: %s', (role) => {
  beforeEach(() => { state.viewer = VIEWERS[role]; });
  const expected = PRIVILEGED_STATUS[role];
  const username = VIEWERS[role]?.username;

  it('quotations export.csv: status, and rows scoped to the viewer', async () => {
    const { GET } = await import('@/app/api/admin/quotations/export.csv/route');
    const res = await GET(req('/api/admin/quotations/export.csv'));
    expect(res.status).toBe(expected);
    if (expected === 200) expect(quotationStore.buildQuotationsCsv).toHaveBeenCalledWith(username);
    else expect(quotationStore.buildQuotationsCsv).not.toHaveBeenCalled();
  });

  it('quotations export.xlsx: status, and rows scoped to the viewer', async () => {
    const { GET } = await import('@/app/api/admin/quotations/export.xlsx/route');
    const res = await GET(req('/api/admin/quotations/export.xlsx'));
    expect(res.status).toBe(expected);
    if (expected === 200) expect(quotationStore.searchQuotations).toHaveBeenCalledWith(undefined, username);
    else expect(quotationStore.searchQuotations).not.toHaveBeenCalled();
  });

  it('products export.csv / export.xlsx (managers keep access)', async () => {
    const csv = await import('@/app/api/admin/products/export.csv/route');
    const xlsx = await import('@/app/api/admin/products/export.xlsx/route');
    expect((await csv.GET(req('/api/admin/products/export.csv'))).status).toBe(expected);
    expect((await xlsx.GET(req('/api/admin/products/export.xlsx'))).status).toBe(expected);
    expect(productStore.buildProductsCsv).toHaveBeenCalledTimes(expected === 200 ? 1 : 0);
    expect(productStore.listProducts).toHaveBeenCalledTimes(expected === 200 ? 1 : 0);
  });

  it('products/[id] PATCH (price editing; managers keep access)', async () => {
    const { PATCH } = await import('@/app/api/admin/products/[id]/route');
    const res = await PATCH(req('/api/admin/products/p1', 'PATCH', { sellingPrice: 10 }), ctx('p1'));
    expect(res.status).toBe(expected);
    expect(productStore.updateProduct).toHaveBeenCalledTimes(expected === 200 ? 1 : 0);
  });

  it('products/[id] DELETE is superadmin-only', async () => {
    const { DELETE } = await import('@/app/api/admin/products/[id]/route');
    const res = await DELETE(req('/api/admin/products/p1', 'DELETE'), ctx('p1'));
    expect(res.status).toBe(DELETE_STATUS[role]);
    expect(productStore.deleteProduct).toHaveBeenCalledTimes(DELETE_STATUS[role] === 200 ? 1 : 0);
  });

  it('quotations/[id] DELETE is superadmin-only', async () => {
    const { DELETE } = await import('@/app/api/admin/quotations/[id]/route');
    const res = await DELETE(req('/api/admin/quotations/q1', 'DELETE'), ctx('q1'));
    expect(res.status).toBe(DELETE_STATUS[role]);
    expect(quotationStore.deleteQuotation).toHaveBeenCalledTimes(DELETE_STATUS[role] === 200 ? 1 : 0);
  });

  it('modules GET', async () => {
    const { GET } = await import('@/app/api/admin/modules/route');
    expect((await GET(req('/api/admin/modules'))).status).toBe(expected);
  });

  it('search: quotations are searched within the viewer scope', async () => {
    const { GET } = await import('@/app/api/search/route');
    const res = await GET(req('/api/search?q=acme'));
    expect(res.status).toBe(expected);
    if (expected === 200) {
      expect(quotationStore.searchQuotations).toHaveBeenCalledWith('acme', username);
      expect(others.listLight).toHaveBeenCalledWith(username, true);
    } else {
      expect(quotationStore.searchQuotations).not.toHaveBeenCalled();
    }
  });
});

// The store side: searchQuotations / buildQuotationsCsv with a viewer apply
// resolveVisibilityScope; without one they stay unscoped (other callers).
describe('quotationStore scoping', () => {
  const findAll = vi.fn(async () => []);
  let store: typeof import('@/lib/quotationStore');
  // One cold import of the real store (with db mocked); a fresh import per
  // case is slow enough to hit the 5s timeout under a full parallel run.
  beforeAll(async () => {
    vi.resetModules();
    vi.doUnmock('@/lib/quotationStore');
    vi.doMock('@/lib/db', () => ({
      db: { Quotation: { findAll }, Project: { findAll: vi.fn(async () => []) }, User: { findAll: vi.fn(async () => []), findOne: vi.fn(async () => null) }, PartnerQuotationShare: { findAll: vi.fn(async () => []) }, Partner: {} },
      sequelize: { query: vi.fn(async () => []) },
      isUuid: () => true
    }));
    vi.doMock('@/lib/departmentScope', () => ({ resolveVisibilityScope: vi.fn(async (u: string) => SCOPES[u]) }));
    vi.doMock('@/lib/email/notifications', () => ({ sendQuotationStatusEmail: vi.fn() }));
    store = await import('@/lib/quotationStore');
  }, 60_000);

  it.each(Object.keys(SCOPES))('viewer %s gets the right where clause', async (username) => {
    findAll.mockClear();
    await store.buildQuotationsCsv(username);
    await store.searchQuotations('acme', username);
    await store.searchQuotations();
    const whereOf = (i: number) => inspect((findAll.mock.calls[i] as unknown as [{ where: object }])[0].where, { depth: 20 });
    const scope = SCOPES[username];
    for (const i of [0, 1]) {
      const where = whereOf(i);
      if (scope.seesOrgWide) expect(where).not.toContain('prepared_by_user_id');
      else for (const id of scope.scopedUserIds ?? []) expect(where).toContain(id);
    }
    // No viewer -> no scope clause at all (unchanged behaviour for other callers).
    expect(whereOf(2)).toBe('{}');
  });
});
