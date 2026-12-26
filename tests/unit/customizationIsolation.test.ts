import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// Organization side of customization requests: an admin acts only on their
// OWN organization's requests, whatever ids or organization the request
// body names; internal attachments are never served to them; and platform
// documents never come out of the generic file routes.

const ORG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const REQ_B = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const REQ_A = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const EVENT = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

const viewer = { value: { userId: 'u1', username: 'ravi', name: 'Ravi', role: 'admin', isPrivileged: true, partnerId: '' } as Record<string, unknown> | null };

vi.mock('@/lib/viewerContext', () => ({ getViewerContext: vi.fn(async () => viewer.value) }));
vi.mock('@/lib/tenant/requestOrg', () => ({ requestOrgId: vi.fn(async () => ORG_A) }));
vi.mock('@/lib/platform/store', () => ({ logPlatformAction: vi.fn(async () => undefined) }));

const record = (id: string, organizationId: string) => ({
  id, number: 'CR-2026-0001', organizationId, organizationName: '', title: 'Assets', category: '', scope: '', spec: '', priority: 'normal',
  status: 'PROPOSAL_SENT', requestedVia: 'organization', requestedBy: 'Ravi', estimateHours: null, estimatedCost: 9999,
  pricing: { oneTimeFee: 35000, discount: 0, gstRate: 18, recurringFee: 0, maintenanceFee: 0 }, eta: null, assignees: ['dev'], moduleKey: null,
  proposalSentAt: null, approvedAt: null, approvedBy: null, deliveredAt: null, createdBy: '', createdAt: '2026-12-01', updatedAt: '2026-12-01'
});

const store = vi.hoisted(() => ({
  getCustomization: vi.fn(),
  listCustomizations: vi.fn(),
  createCustomization: vi.fn(),
  decideByClient: vi.fn(),
  listEvents: vi.fn(async () => []),
  listMilestones: vi.fn(async () => []),
  addComment: vi.fn(),
  findAttachment: vi.fn(async () => null)
}));
vi.mock('@/lib/platform/customizationStore', () => store);

const fileStore = vi.hoisted(() => ({ getPlatformFile: vi.fn(async () => null) }));
vi.mock('@/lib/fileStorage', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/fileStorage')>()), getPlatformFile: fileStore.getPlatformFile }));
vi.mock('@/lib/db', () => ({ sequelize: { query: vi.fn(async () => []) }, isUuid: (v: string) => /^[0-9a-f-]{36}$/i.test(v) }));

const req = (url: string, init?: ConstructorParameters<typeof NextRequest>[1]) => new NextRequest(`http://localhost${url}`, init);
const ctx = <T,>(params: T) => ({ params: Promise.resolve(params) });

beforeEach(() => {
  vi.clearAllMocks();
  viewer.value = { userId: 'u1', username: 'ravi', name: 'Ravi', role: 'admin', isPrivileged: true, partnerId: '' };
  // The store answers only for the organization it is asked about.
  store.getCustomization.mockImplementation(async (id: string, orgId?: string) => {
    const owner = id === REQ_A ? ORG_A : id === REQ_B ? ORG_B : null;
    return owner && (!orgId || orgId === owner) ? record(id, owner) : null;
  });
  store.listCustomizations.mockResolvedValue([record(REQ_A, ORG_A)]);
  store.createCustomization.mockImplementation(async (input: { organizationId: string }) => record(REQ_A, input.organizationId));
  store.decideByClient.mockImplementation(async (id: string, orgId: string) => record(id, orgId));
});

describe('organization-side customization routes', () => {
  it('lists only the signed-in organization’s requests', async () => {
    const { GET } = await import('../../app/api/admin/customizations/route');
    const res = await GET(req('/api/admin/customizations'));
    expect(res.status).toBe(200);
    expect(store.listCustomizations).toHaveBeenCalledWith({ organizationId: ORG_A });
  }, 30_000);

  it('a new request belongs to the signed-in organization, never to one named in the body', async () => {
    const { POST } = await import('../../app/api/admin/customizations/route');
    const res = await POST(req('/api/admin/customizations', { method: 'POST', body: JSON.stringify({ title: 'Asset management', organizationId: ORG_B }) }));
    expect(res.status).toBe(201);
    expect(store.createCustomization).toHaveBeenCalledWith(expect.objectContaining({ organizationId: ORG_A, via: 'organization' }));
  });

  it('another organization’s request is not found — read, decide, comment or download', async () => {
    const detail = await import('../../app/api/admin/customizations/[id]/route');
    expect((await detail.GET(req(`/api/admin/customizations/${REQ_B}`), ctx({ id: REQ_B }))).status).toBe(404);
    expect(store.getCustomization).toHaveBeenCalledWith(REQ_B, ORG_A);

    const decision = await import('../../app/api/admin/customizations/[id]/decision/route');
    const d = await decision.POST(req(`/api/admin/customizations/${REQ_B}/decision`, { method: 'POST', body: JSON.stringify({ decision: 'approve' }) }), ctx({ id: REQ_B }));
    expect(d.status).toBe(404);
    expect(store.decideByClient).not.toHaveBeenCalled();

    const comments = await import('../../app/api/admin/customizations/[id]/comments/route');
    const form = new FormData();
    form.set('body', 'hello');
    expect((await comments.POST(req(`/api/admin/customizations/${REQ_B}/comments`, { method: 'POST', body: form }), ctx({ id: REQ_B }))).status).toBe(404);
    expect(store.addComment).not.toHaveBeenCalled();

    const files = await import('../../app/api/admin/customizations/[id]/attachments/[eventId]/route');
    expect((await files.GET(req(`/api/admin/customizations/${REQ_B}/attachments/${EVENT}`), ctx({ id: REQ_B, eventId: EVENT }))).status).toBe(404);
    expect(store.findAttachment).not.toHaveBeenCalled();
  }, 30_000);

  it('the client’s own decision is made in its own organization', async () => {
    const decision = await import('../../app/api/admin/customizations/[id]/decision/route');
    const res = await decision.POST(req(`/api/admin/customizations/${REQ_A}/decision`, { method: 'POST', body: JSON.stringify({ decision: 'approve' }) }), ctx({ id: REQ_A }));
    expect(res.status).toBe(200);
    expect(store.decideByClient).toHaveBeenCalledWith(REQ_A, ORG_A, 'approve', '', expect.objectContaining({ type: 'organization' }));
  });

  it('the detail never carries internal cost or team', async () => {
    const detail = await import('../../app/api/admin/customizations/[id]/route');
    const body = await (await detail.GET(req(`/api/admin/customizations/${REQ_A}`), ctx({ id: REQ_A }))).json();
    expect(body.request).not.toHaveProperty('estimatedCost');
    expect(body.request).not.toHaveProperty('assignees');
    expect(store.listEvents).toHaveBeenCalledWith(REQ_A, true);
  });

  it('only client-visible attachments are looked up', async () => {
    const files = await import('../../app/api/admin/customizations/[id]/attachments/[eventId]/route');
    await files.GET(req(`/api/admin/customizations/${REQ_A}/attachments/${EVENT}`), ctx({ id: REQ_A, eventId: EVENT }));
    expect(store.findAttachment).toHaveBeenCalledWith(REQ_A, EVENT, true);
  });

  it('non-privileged accounts are refused', async () => {
    viewer.value = { ...viewer.value, isPrivileged: false };
    const { GET } = await import('../../app/api/admin/customizations/route');
    expect((await GET(req('/api/admin/customizations'))).status).toBe(403);
    viewer.value = null;
    expect((await GET(req('/api/admin/customizations'))).status).toBe(401);
  });
});

describe('platform documents stay out of the generic file routes', () => {
  it('recognises the reserved folder with or without the organization prefix', async () => {
    const { isPlatformStorageKey } = await import('../../lib/fileStorage');
    expect(isPlatformStorageKey(`orgs/${ORG_A}/platform/payments/x.pdf`)).toBe(true);
    expect(isPlatformStorageKey('platform/customizations/x.pdf')).toBe(true);
    expect(isPlatformStorageKey(`orgs/${ORG_A}/uploads/platform/x.pdf`)).toBe(false);
    expect(isPlatformStorageKey('uploads/bills/x.pdf')).toBe(false);
  });

  it('getFile never serves one, and putFile refuses to write one', async () => {
    const { getFile, putFile, UnsupportedFileTypeError } = await import('../../lib/fileStorage');
    expect(await getFile(`orgs/${ORG_A}/platform/payments/proof.pdf`)).toBeNull();
    await expect(putFile('platform/x.pdf', new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], 'x.pdf'))).rejects.toBeInstanceOf(UnsupportedFileTypeError);
  });
});
