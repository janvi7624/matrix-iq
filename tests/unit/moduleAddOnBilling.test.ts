import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_INFRA_BILLING } from '../../lib/platform/infraBillingRules';
import { moduleAddOnItems } from '../../lib/platform/pricingShared';

// Monthly invoices with a Module Master add-on (docs/enterprise-saas-audit.md
// §21), end to end through lib/platform/billing.ts on a fake database:
// the add-on is drafted as a line, GST is added on top, and it is left out
// (with the reason shown) while the organization can't use the module.

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const st = vi.hoisted(() => ({
  profile: {} as Record<string, unknown>,
  invoices: [] as Record<string, unknown>[],
  lines: [] as Record<string, unknown>[],
  resolved: new Map<string, { entitled: boolean; blockedBy: string | null }>(),
  resolveCalls: 0,
  resolveFails: false,
  chargedReads: 0,
  /** What another invoice run does while this one waits for the lock. */
  whileWaiting: null as (() => void) | null,
  // Priced module grants (organization_module_entitlements), by module key and price.
  grants: [] as { moduleKey: string; priceMonthly: number }[]
}));

vi.mock('../../lib/db', () => ({
  isUuid: () => true,
  sequelize: {
    transaction: async (fn: (t: object) => unknown) => fn({}),
    query: async (sql: string, opts: { replacements?: Record<string, unknown> }) => {
      const r = opts.replacements ?? {};
      if (sql.includes('FROM organizations o WHERE o.id')) return [{ id: ORG, name: 'Acme', legal_name: null, status: 'active', profile: st.profile, user_count: 4 }];
      // A registered seller, so GST is charged (no GSTIN means no GST).
      if (sql.includes('FROM platform_settings')) return [{ value: { sellerName: 'NANTA TECH', sellerGstin: '27AAAAA0000A1Z5', sellerStateCode: '27', defaultRate: 18 } }];
      if (sql.includes('FROM customization_requests')) return [];
      if (sql.includes('pg_advisory_xact_lock')) {
        st.whileWaiting?.();
        return [{}];
      }
      if (sql.includes('SELECT number FROM platform_invoices WHERE organization_id')) return [];
      if (sql.includes('SELECT DISTINCT l.source_ref')) {
        st.chargedReads++;
        const live = new Set(st.invoices.filter((i) => i.status !== 'void').map((i) => i.id));
        return st.lines.filter((l) => l.sourceRef === r.sourceRef && live.has(l.invoiceId)).map((l) => ({ source_ref: l.sourceRef }));
      }
      if (sql.includes('COALESCE(MAX(')) return [{ n: st.invoices.length }];
      if (sql.startsWith('INSERT INTO platform_invoices')) {
        const row = { id: `00000000-0000-4000-8000-${String(st.invoices.length + 1).padStart(12, '0')}`, ...r };
        st.invoices.push(row);
        return [row];
      }
      if (sql.includes('INSERT INTO platform_invoice_lines')) {
        st.lines.push({ ...r });
        return [{ id: 'l' }];
      }
      throw new Error(`unexpected SQL: ${sql.slice(0, 80)}`);
    }
  }
}));
vi.mock('../../lib/fileStorage', () => ({ putPlatformFile: vi.fn() }));
vi.mock('../../lib/platform/planStore', () => ({
  getPlatformPlan: async () => ({ id: 'pro', name: 'Pro', price_monthly: 1000, included_users: 10, extra_user_price: 0, modules: [] })
}));
vi.mock('../../lib/platform/pricing', () => ({
  getPricingRules: async () => ({ rules: { tiers: [{ upTo: 50, multiplier: 1 }], annualDiscountPct: 10 }, updatedAt: null, updatedBy: null }),
  getAddOns: async () => ({
    items: moduleAddOnItems([{ key: 'fleet', name: 'Fleet', description: '', status: 'active', availability: 'platform', priceMonthly: 1500 }])
  })
}));
vi.mock('../../lib/platform/entitlementStore', () => ({
  listOrgOverrides: async () =>
    st.grants.map((g, i) => ({ id: `g${i}`, moduleKey: g.moduleKey, source: 'assigned', effect: 'grant', startsAt: '2020-01-01T00:00:00Z', expiresAt: null, priceMonthly: g.priceMonthly, reason: '', createdBy: 'x', createdAt: '2020-01-01T00:00:00Z', revokedAt: null, revokedBy: null })),
  listModules: async () => [{ key: 'fleet', name: 'Fleet' }, { key: 'yard', name: 'Yard' }],
  resolveOrgEntitlements: async () => {
    st.resolveCalls++;
    if (st.resolveFails) throw new Error('entitlements unavailable');
    return st.resolved;
  }
}));
vi.mock('../../lib/platform/infraBilling', () => ({ getInfraBilling: async () => ({ ...DEFAULT_INFRA_BILLING }), infraUsageFor: async () => null }));

const billing = await import('../../lib/platform/billing');
const linesOf = (id: unknown) => st.lines.filter((l) => l.invoiceId === id);

beforeEach(() => {
  st.profile = { plan: 'pro', addOns: [{ key: 'module:fleet', priceMonthly: 1500 }] };
  st.invoices = [];
  st.lines = [];
  st.resolved = new Map([['fleet', { entitled: true, blockedBy: null }]]);
  st.resolveCalls = 0;
  st.resolveFails = false;
  st.chargedReads = 0;
  st.whileWaiting = null;
  st.grants = [{ moduleKey: 'fleet', priceMonthly: 900 }];
});

describe('the installation charge on the subscription invoice', () => {
  const installation = { hosting: 'onprem', amount: 75000, done: [] };
  const refs = (i: number) => linesOf(st.invoices[i].id).map((l) => [l.sourceRef, l.amount, l.recurring]);
  beforeEach(() => {
    st.grants = [];
    st.profile = { plan: 'pro', addOns: [], installation };
  });

  it('is added once, with GST, and not to the next month', async () => {
    await billing.generateSubscriptionInvoice(ORG, '2026-12', 'me');
    await billing.generateSubscriptionInvoice(ORG, '2027-01', 'me');
    expect(refs(0)).toEqual([['plan', 1000, true], ['installation:onprem', 75000, false]]);
    expect(st.invoices[0]).toMatchObject({ amount: 76000, total: 89680 });
    expect(refs(1)).toEqual([['plan', 1000, true]]);
  });

  it('is not multiplied by 12 or discounted on a yearly invoice', async () => {
    st.profile = { ...st.profile, billingCycle: 'yearly' };
    await billing.generateSubscriptionInvoice(ORG, '2026-12', 'me');
    expect(refs(0)).toEqual([['plan', 12000, true], ['installation:onprem', 75000, false]]);
    expect(st.invoices[0]).toMatchObject({ discount: 1200, amount: 85800 });
  });

  it('is due again when the invoice that carried it is voided', async () => {
    await billing.generateSubscriptionInvoice(ORG, '2026-12', 'me');
    st.invoices[0].status = 'void';
    await billing.generateSubscriptionInvoice(ORG, '2027-01', 'me');
    expect(refs(1)).toContainEqual(['installation:onprem', 75000, false]);
  });

  it('is left out when another invoice took it while this one waited for the lock', async () => {
    expect((await billing.previewSubscription(ORG))!.installation).toMatchObject({ amount: 75000, sourceRef: 'installation:onprem' });
    st.whileWaiting = () => {
      st.whileWaiting = null; // numbering the invoice takes a lock too
      st.invoices.push({ id: 'other', status: 'draft' });
      st.lines.push({ invoiceId: 'other', sourceRef: 'installation:onprem' });
    };
    await billing.generateSubscriptionInvoice(ORG, '2027-01', 'me');
    expect(refs(1)).toEqual([['plan', 1000, true]]);
  });

  it('organizations from before the charge, or with nothing to pay for it, get no such line', async () => {
    for (const profile of [{ plan: 'pro', addOns: [] }, { plan: 'pro', addOns: [], installation: { ...installation, amount: 0 } }]) {
      st.profile = profile;
      expect((await billing.previewSubscription(ORG))!.installation).toBeNull();
    }
    expect(st.chargedReads).toBe(0);
  });
});

describe('a Module Master add-on on the monthly invoice', () => {
  it('is drafted as its own add-on line, with GST on top; the priced grant for it is not charged again', async () => {
    await billing.generateSubscriptionInvoice(ORG, '2026-12', 'me');
    const lines = linesOf(st.invoices[0].id);
    expect(lines.map((l) => [l.kind, l.description, l.amount])).toEqual([
      ['plan', 'MatrixIQ subscription', 1000],
      ['addon', 'Add-on: Fleet', 1500]
    ]);
    expect(st.invoices[0]).toMatchObject({ amount: 2500, total: 2950 }); // 18% GST on top
  });

  it('is left out while the organization can’t use the module, and the preview says why — and so is its priced grant (§23)', async () => {
    st.resolved = new Map([['fleet', { entitled: false, blockedBy: 'not-live' }]]);
    const preview = await billing.previewSubscription(ORG);
    expect(preview!.lines.map((l) => l.sourceRef)).toEqual(['plan']);
    expect(preview!.notBilled).toEqual([
      { key: 'module:fleet', name: 'Fleet', reason: 'the module is not active in the Module Master' },
      { key: 'grant:fleet', name: 'Fleet (priced grant)', reason: 'the module is not active in the Module Master' }
    ]);
  });

  it('refuses the invoice when entitlements can’t be read, rather than guess', async () => {
    st.resolveFails = true;
    await expect(billing.generateSubscriptionInvoice(ORG, '2026-12', 'me')).rejects.toThrow(/entitlements unavailable/);
    expect(st.invoices).toEqual([]);
  });

  it('entitlements are read only when the organization holds a Module Master add-on or a priced grant', async () => {
    st.profile = { plan: 'pro', addOns: [{ key: 'expenses', priceMonthly: 300 }] };
    st.grants = [];
    const preview = await billing.previewSubscription(ORG);
    expect(st.resolveCalls).toBe(0);
    expect(preview!.notBilled).toEqual([]);
  });
});

describe('a priced module grant on the monthly invoice (§23)', () => {
  beforeEach(() => {
    st.profile = { plan: 'pro', addOns: [] };
  });

  it('is billed while the organization can use the module', async () => {
    st.resolved = new Map([['fleet', { entitled: true, blockedBy: null }]]);
    const preview = await billing.previewSubscription(ORG);
    expect(preview!.lines.map((l) => [l.sourceRef, l.amount])).toEqual([['plan', 1000], ['module:fleet', 900]]);
    expect(preview!.notBilled).toEqual([]);
  });

  it('is not billed while the module is restricted, archived, built for another organization, missing a dependency, or gone', async () => {
    for (const [r, reason] of [
      [{ entitled: false, blockedBy: 'restricted' }, 'the module is restricted for this organization'],
      [{ entitled: false, blockedBy: 'not-live' }, 'the module is not active in the Module Master'],
      [{ entitled: false, blockedBy: 'not-owner' }, 'the module is built for another organization'],
      [{ entitled: false, blockedBy: 'dependency' }, 'the module needs a module this organization does not have'],
      [null, 'the module is no longer in the Module Master']
    ] as const) {
      st.resolved = r ? new Map([['fleet', r]]) : new Map();
      const preview = await billing.previewSubscription(ORG);
      expect(preview!.lines.map((l) => l.sourceRef)).toEqual(['plan']);
      expect(preview!.notBilled).toEqual([{ key: 'grant:fleet', name: 'Fleet (priced grant)', reason }]);
    }
  });

  it('only the blocked grant is left out; the drafted invoice carries the rest, with GST', async () => {
    st.grants = [{ moduleKey: 'fleet', priceMonthly: 900 }, { moduleKey: 'yard', priceMonthly: 400 }];
    st.resolved = new Map([['fleet', { entitled: false, blockedBy: 'restricted' }], ['yard', { entitled: true, blockedBy: null }]]);
    await billing.generateSubscriptionInvoice(ORG, '2026-12', 'me');
    expect(linesOf(st.invoices[0].id).map((l) => [l.sourceRef, l.amount])).toEqual([['plan', 1000], ['module:yard', 400]]);
    expect(st.invoices[0]).toMatchObject({ amount: 1400, total: 1652 });
  });

  it('refuses the invoice when entitlements can’t be read', async () => {
    st.resolveFails = true;
    await expect(billing.generateSubscriptionInvoice(ORG, '2026-12', 'me')).rejects.toThrow(/entitlements unavailable/);
    expect(st.invoices).toEqual([]);
  });
});
