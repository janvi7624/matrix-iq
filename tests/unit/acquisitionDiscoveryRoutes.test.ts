import { beforeEach, describe, expect, it, vi } from 'vitest';

const st = vi.hoisted(() => ({ role: 'user', search: vi.fn(), add: vi.fn(), audit: vi.fn(), sweep: vi.fn() }));
vi.mock('../../lib/db', () => ({ db: {}, sequelize: {}, isUuid: (s: string) => /^[0-9a-f-]{36}$/.test(s) }));
vi.mock('../../lib/viewerContext', () => ({ getViewerContext: async () => (st.role ? { userId: 'u1', username: 'qa_test', role: st.role } : null) }));
vi.mock('../../lib/tenant/requestOrg', () => ({ requestOrgId: async () => 'org-a' }));
vi.mock('../../lib/auditLogStore', () => ({ logAudit: st.audit }));
vi.mock('../../lib/acquisition/autonomous', () => ({ triggerAcquisitionSweep: st.sweep }));
vi.mock('../../lib/acquisition/discovery/service', () => ({ searchCompanies: st.search, addDiscovered: st.add }));

import { POST as search } from '../../app/api/acquisition/discovery/route';
import { POST as add } from '../../app/api/acquisition/discovery/add/route';
import { DiscoveryError } from '../../lib/acquisition/discovery/types';

const ID = '11111111-1111-4111-8111-111111111111';
const req = (body: unknown) => new Request('http://x/api', { method: 'POST', body: JSON.stringify(body) }) as never;
const Q = { city: 'Surat', category: 'hotel' };

beforeEach(() => {
  st.role = 'user';
  vi.clearAllMocks();
});

describe('company search routes', () => {
  it('refuse signed-out users and roles outside sales, before doing anything', async () => {
    for (const [role, status] of [['', 401], ['engineer', 403], ['hr', 403]] as const) {
      st.role = role;
      expect((await search(req(Q))).status).toBe(status);
      expect((await add(req({ searchId: ID, ids: ['way/1'] }))).status).toBe(status);
    }
    expect(st.search).not.toHaveBeenCalled();
    expect(st.add).not.toHaveBeenCalled();
  });
  it('take the organisation from the session, not the request', async () => {
    st.search.mockResolvedValue({ status: 'ok', companies: [] });
    await search(req({ ...Q, org: 'org-b' }));
    expect(st.search).toHaveBeenCalledWith('org-a', 'u1', Q);
  });
  it('answer each expected failure with its own status', async () => {
    expect((await search(req({ city: 'Surat"];', category: 'hotel' }))).status).toBe(400);
    st.search.mockResolvedValueOnce({ status: 'limit', limit: 20 });
    expect((await search(req(Q))).status).toBe(429);
    for (const [code, status] of [['not_configured', 503], ['city_not_found', 404], ['busy', 503], ['unavailable', 502]] as const) {
      st.search.mockRejectedValueOnce(new DiscoveryError(code, 'QA_TEST_ message'));
      const res = await search(req(Q));
      expect([res.status, (await res.json()).error]).toEqual([status, 'QA_TEST_ message']);
    }
    st.search.mockRejectedValueOnce(Object.assign(new Error('x'), { parent: { code: '42P01' } }));
    expect((await search(req(Q))).status).toBe(503);
  });
  it('audit each added company and start the AI only when something was added', async () => {
    st.add.mockResolvedValueOnce({ status: 'ok', created: [{ id: 'p1', companyName: 'QA_TEST_ Inn' }, { id: 'p2', companyName: 'QA_TEST_ Two' }], duplicates: 1, rejected: 0 });
    expect(await (await add(req({ searchId: ID, ids: ['way/1'] }))).json()).toEqual({ created: 2, duplicates: 1, rejected: 0 });
    expect(st.audit).toHaveBeenCalledTimes(2);
    expect(st.sweep).toHaveBeenCalledOnce();
    st.add.mockResolvedValueOnce({ status: 'ok', created: [], duplicates: 1, rejected: 0 });
    await add(req({ searchId: ID, ids: ['way/1'] }));
    expect(st.sweep).toHaveBeenCalledOnce();
    expect((await add(req({ searchId: 'nope', ids: ['way/1'] }))).status).toBe(404);
  });
});
