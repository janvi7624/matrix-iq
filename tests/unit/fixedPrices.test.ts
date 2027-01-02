import { describe, expect, it, vi } from 'vitest';

const rows = vi.hoisted(() => ({ own: [] as unknown[], org: '' }));
vi.mock('@/lib/platform/featureFlags', () => ({ isFeatureEnabled: async () => false }));
vi.mock('@/lib/productOverrideStore', () => ({ listOverrides: async () => rows.own }));
vi.mock('@/lib/tenant/configOrg', () => ({ configOrgId: async () => rows.org }));
const viewer = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('@/lib/viewerContext', () => ({ getViewerContext: async () => viewer.value }));

import { GET } from '@/app/api/product-catalog/route';
import { NANTA_ORG_ID } from '@/lib/tenant/organizations';

// The calculators' prices that are not in a product record: who is sent them.
const OTHER_ORG = '84a00ebd-0000-4000-8000-000000000000';
const ask = async (org: string, own: { catalog: string }[] = []) => {
  viewer.value = { userId: 'u' };
  rows.org = org;
  rows.own = own.map((o) => ({ productKey: 'MY-1', name: 'Mine', fields: { details: 'Mine' }, ...o }));
  return (await (await GET({} as never)).json()) as { records: Record<string, unknown>; prices: { led: unknown; ai: unknown; services: unknown } };
};

describe('fixed prices from /api/product-catalog', () => {
  it('nothing without signing in', async () => {
    viewer.value = null;
    const res = await GET({} as never);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
  });

  it('NANTA gets all of them', async () => {
    const { prices } = await ask(NANTA_ORG_ID);
    expect(prices).toMatchObject({ led: { installationPerSqFt: expect.any(Number) }, ai: { installationSiteMin: expect.any(Number) }, services: { meetiq: {}, ntalk: {} } });
  });

  it('an organization without the product list gets none', async () => {
    expect(await ask(OTHER_ORG)).toMatchObject({ records: {}, prices: { led: null, ai: null, services: null } });
    expect((await ask(OTHER_ORG, [{ catalog: 'standee' }, { catalog: 'aio' }])).prices).toEqual({ led: null, ai: null, services: null });
  });

  it('with its own LED or AI products it gets that calculator’s prices only, as its total needs them', async () => {
    const led = (await ask(OTHER_ORG, [{ catalog: 'led' }])).prices;
    expect(led.led).not.toBeNull();
    expect([led.ai, led.services]).toEqual([null, null]);
    const ai = (await ask(OTHER_ORG, [{ catalog: 'ai-bundles' }])).prices;
    expect(ai.ai).not.toBeNull();
    expect([ai.led, ai.services]).toEqual([null, null]);
  });
});
