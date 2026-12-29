import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { compareLevels } from '../../lib/imd/levels';
import { priceDesign, type PricingCatalogItem, type PricingRoomItem } from '../../lib/imd/pricing';

// The public client link, with the database and notifications replaced.
const h = vi.hoisted(() => ({ row: {} as Record<string, unknown>, timeline: vi.fn(), notify: vi.fn() }));
vi.mock('@/lib/db', () => ({
  sequelize: {
    query: async (sql: string, o: { replacements: Record<string, unknown> }) => {
      if (sql.includes('SET response =')) Object.assign(h.row, { response: o.replacements.response, response_note: o.replacements.note, responder_name: o.replacements.name, responded_at: new Date() });
      return [h.row];
    }
  },
  db: { ProjectTimelineEvent: { create: h.timeline }, User: { findByPk: async () => ({ get: () => 'QA_TEST_designer' }) } }
}));
vi.mock('@/lib/tenant/hostOrg', () => ({ resolveHostOrganization: async () => ({ id: 'org', status: 'active' }) }));
vi.mock('@/lib/tenant/context', () => ({ runAsOrg: (_: string, fn: () => unknown) => fn() }));
vi.mock('@/lib/tenant/scoping', () => ({ sqlOrgId: async () => 'org' }));
vi.mock('@/lib/notificationStore', () => ({ notifyUsers: h.notify }));
vi.mock('@/lib/imd/catalogStore', () => ({ ImdError: class ImdError extends Error {} }));

import { GET, POST } from '../../app/api/public/design-share/[token]/route';

const token = 'a'.repeat(43);
const ctx = { params: Promise.resolve({ token }) };
const call = (body?: object) => new NextRequest(`http://localhost/api/public/design-share/${token}`, body && { method: 'POST', body: JSON.stringify(body) });

const finish = { key: 'f', label: 'Finish', required: true, choices: [{ key: 'good', label: 'Good: Laminate', price_delta: 0 }, { key: 'better', label: 'Better: Veneer', price_delta: 200 }, { key: 'best', label: 'Best: Teak', price_delta: 500 }] };
const sofa: PricingCatalogItem = { id: 's', name: 'Sofa', pricing_method: 'fixed', unit: 'nos', rate: 1000, gst_percent: 18, option_groups: [finish] };
const rows: PricingRoomItem[] = [{ id: '1', room: 'Living', catalogItem: sofa, qty: 1, options: { f: 'good' } }, { id: '2', room: 'Living', catalogItem: sofa, qty: 1, options: { f: 'good' }, rate_override: 5 }];
const price = (r: PricingRoomItem[]) => priceDesign(r, [], {});

beforeEach(() => {
  h.timeline.mockClear();
  h.notify.mockClear();
  h.row = { link_id: 'l', design_id: 'd', design_name: 'QA_TEST_ design', project_id: 'p', version_no: 1, allow_response: true, expires_at: new Date(), response: null, design_created_by: 'u', boq: { ...price(rows), levels: compareLevels(rows, price) } };
});

describe('client link: finish levels', () => {
  it('sends prices and finish names, nothing about how they were made', async () => {
    const { levels } = await (await GET(call(), ctx)).json();
    expect(levels).toEqual({ chosen: 'good', totals: [1185.9, 1421.9, 1775.9], items: [{ name: 'Sofa', qty: 1, finishes: ['Laminate', 'Veneer', 'Teak'] }], same: 1 });
  });

  it('has no levels when the version was saved without them', async () => {
    h.row.boq = price(rows);
    expect((await (await GET(call(), ctx)).json()).levels).toBeNull();
  });

  it('tells the designer which level the client wants', async () => {
    const res = await POST(call({ response: 'changes_requested', name: 'Asha', level: 'best' }), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ response: 'changes_requested', response_note: 'Please use the Best finishes (₹1,775.90 with GST).' });
    expect(h.timeline.mock.calls[0][0].remarks).toContain('Best finishes');
    expect(h.notify.mock.calls[0][1]).toMatchObject({ title: 'Client requested design changes', body: expect.stringContaining('Best finishes') });
  });

  it('records nothing when another level is sent as an approval', async () => {
    const res = await POST(call({ response: 'approved', name: 'Asha', level: 'best' }), ctx);
    expect(res.status).toBe(400);
    expect(h.row.response).toBeNull();
    expect(h.notify).not.toHaveBeenCalled();
  });
});
