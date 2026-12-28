import { describe, it, expect, vi, beforeEach } from 'vitest';

const LEAD = '11111111-1111-4111-8111-111111111111';
const state = vi.hoisted(() => ({ viewer: null as null | { username: string }, visibleTo: ['asha'], found: true }));

vi.mock('../../lib/viewerContext', () => ({ getViewerContext: vi.fn(async () => state.viewer) }));
vi.mock('../../lib/leadStore', () => ({
  leadStore: {},
  canWorkLead: vi.fn(),
  canViewLead: vi.fn(async (u: string) => state.visibleTo.includes(u)),
  findLeadById: vi.fn(async (id: string) => (state.found ? { id, name: 'QA lead', meta_raw_field_data: [{ name: 'phone', values: ['1'] }] } : undefined))
}));
vi.mock('../../lib/auditLogStore', () => ({ logAudit: vi.fn() }));

import { GET } from '../../app/api/leads/[id]/route';
import { findLeadById } from '../../lib/leadStore';

const get = () => GET({} as never, { params: Promise.resolve({ id: LEAD }) });

beforeEach(() => {
  vi.clearAllMocks();
  state.viewer = { username: 'asha' };
  state.found = true;
});

describe('GET /api/leads/[id]', () => {
  it('returns the lead to someone whose list contains it, without raw Meta answers', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: LEAD, name: 'QA lead', meta_raw_field_data: [] });
  });
  it('answers the same 404 for a hidden lead and a missing one, and never loads the hidden one', async () => {
    state.viewer = { username: 'ravi' };
    const hidden = await get();
    expect(findLeadById).not.toHaveBeenCalled();
    state.viewer = { username: 'asha' };
    state.found = false;
    const missing = await get();
    expect([hidden.status, missing.status]).toEqual([404, 404]);
    expect(await hidden.json()).toEqual(await missing.json());
  });
  it('needs a login', async () => {
    state.viewer = null;
    expect((await get()).status).toBe(401);
  });
});
