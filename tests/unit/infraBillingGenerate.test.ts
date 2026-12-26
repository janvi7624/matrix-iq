import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { DEFAULT_INFRA_BILLING, GB, type InfraBilling, type InfraUsageReading } from '../../lib/platform/infraBillingRules';

// Phase 8 — monthly invoices with infrastructure charges, the client's own
// invoices, and the Platform setting's route, without a database
// (docs/enterprise-saas-audit.md §16). platform_invoices / _lines are an
// in-memory table behind a fake sequelize.query.

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const st = vi.hoisted(() => ({
  invoices: [] as Record<string, unknown>[],
  lines: [] as Record<string, unknown>[],
  billing: null as unknown as InfraBilling,
  usage: null as InfraUsageReading | null,
  usageReads: 0,
  saved: [] as { input: Record<string, unknown>; version: number }[]
}));

vi.mock('../../lib/db', () => ({
  isUuid: (v: string) => /^[0-9a-f-]{36}$/i.test(v),
  sequelize: {
    transaction: async (fn: (t: object) => unknown) => fn({}),
    query: async (sql: string, opts: { replacements?: Record<string, unknown> }) => {
      const r = opts.replacements ?? {};
      if (sql.includes('FROM organizations o WHERE o.id')) return r.orgId === ORG ? [{ id: ORG, name: 'Acme', legal_name: null, status: 'active', profile: { plan: 'pro' }, user_count: 4 }] : [];
      if (sql.includes('SELECT id, name FROM organizations WHERE id')) return r.orgId === ORG ? [{ id: ORG, name: 'Acme' }] : [];
      if (sql.includes("FROM organizations WHERE status = 'active'")) return [{ id: ORG, name: 'Acme' }];
      if (sql.includes('FROM platform_settings')) return [];
      if (sql.includes('FROM customization_requests')) return [];
      if (sql.includes('pg_advisory_xact_lock')) return [{}];
      if (sql.includes('SELECT number FROM platform_invoices WHERE organization_id')) {
        // The month lookup must be per kind, or a separate infrastructure invoice would block (or be blocked by) the subscription one.
        if (!/kind = :kind AND status <> 'void'\s+AND period_start <= CAST\(:end AS date\) AND period_end >= CAST\(:start AS date\)/.test(sql)) throw new Error('month lookup must filter by kind, overlapping period and status');
        return st.invoices.filter((i) => i.organization_id === r.orgId && i.kind === r.kind && i.period_start <= r.end && i.period_start >= r.start && i.status !== 'void').map((i) => ({ number: i.number }));
      }
      if (sql.includes('COALESCE(MAX(')) return [{ n: st.invoices.length }];
      if (sql.startsWith('INSERT INTO platform_invoices')) {
        const row = { id: `00000000-0000-4000-8000-${String(st.invoices.length + 1).padStart(12, '0')}`, status: 'draft', organization_id: r.organizationId, number: r.number, kind: r.kind, period_start: r.periodStart, amount: r.amount, total: r.total };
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
vi.mock('../../lib/platform/planStore', () => ({ getPlatformPlan: async () => ({ id: 'pro', name: 'Pro', price_monthly: 1000, included_users: 10, extra_user_price: 0, modules: [] }) }));
vi.mock('../../lib/platform/pricing', () => ({
  getAddOns: async () => ({ items: [] }),
  getPricingRules: async () => ({ rules: { tiers: [{ upTo: 50, multiplier: 1 }], annualDiscountPct: 10 }, updatedAt: null, updatedBy: null })
}));
vi.mock('../../lib/platform/entitlementStore', () => ({ listOrgOverrides: async () => [], listModules: async () => [] }));
vi.mock('../../lib/platform/infraBilling', () => ({
  getInfraBilling: async () => st.billing,
  infraUsageFor: async () => {
    st.usageReads++;
    return st.usage;
  },
  saveInfraBilling: async (_org: string, input: Record<string, unknown>, version: number) => {
    if (version !== st.billing.version) {
      const { InvoiceInputError } = await import('../../lib/platform/invoiceRules');
      throw new InvoiceInputError('Someone else changed this setting meanwhile. Reload and try again.');
    }
    st.saved.push({ input, version });
    return { ...st.billing, ...input, version: version + 1 };
  }
}));

const routeAuth = vi.hoisted(() => ({ allow: true, audits: [] as string[] }));
vi.mock('../../lib/platform/routeAuth', () => ({
  platformRoute: async () =>
    routeAuth.allow
      ? { viewer: { email: 'billing@nanta.example' }, audit: async (action: string) => void routeAuth.audits.push(action) }
      : NextResponse.json({ error: 'Forbidden' }, { status: 403 })
}));
vi.mock('../../lib/platform/store', () => ({ findOrganization: async (id: string) => (id === ORG ? { id: ORG, status: 'active' } : null) }));

const billing = await import('../../lib/platform/billing');
const route = await import('../../app/api/platform/organizations/[id]/infrastructure-billing/route');

beforeEach(() => {
  st.invoices = [];
  st.lines = [];
  st.billing = { ...DEFAULT_INFRA_BILLING };
  st.usage = null;
  st.usageReads = 0;
  st.saved = [];
  routeAuth.allow = true;
  routeAuth.audits = [];
});

const linesOf = (invoiceId: unknown) => st.lines.filter((l) => l.invoiceId === invoiceId);

describe('monthly invoices with infrastructure', () => {
  it('included: the subscription invoice has no infrastructure line and usage is never read', async () => {
    const r = await billing.generateMonthlyInvoices(ORG, '2026-12', 'me');
    expect(r.created.map((c) => c.kind)).toEqual(['subscription']);
    expect(linesOf(st.invoices[0].id).map((l) => l.kind)).toEqual(['plan']);
    expect(st.usageReads).toBe(0);
  });

  it('monthly add-on: its own infrastructure line on the subscription invoice', async () => {
    st.billing = { ...DEFAULT_INFRA_BILLING, mode: 'monthly_addon', monthlyAmount: 3000, maintenanceMonthly: 500, version: 1 };
    const r = await billing.generateMonthlyInvoices(ORG, '2026-12', 'me');
    expect(r.created).toHaveLength(1);
    expect(linesOf(st.invoices[0].id).map((l) => [l.kind, l.amount])).toEqual([['plan', 1000], ['infrastructure', 3000], ['maintenance', 500]]);
    expect(st.invoices[0].amount).toBe(4500);
  });

  it('separate: a subscription invoice without it, plus its own infrastructure invoice; a second run makes none', async () => {
    st.billing = { ...DEFAULT_INFRA_BILLING, mode: 'separate', monthlyAmount: 3000, version: 1 };
    const r = await billing.generateMonthlyInvoices(ORG, '2026-12', 'me');
    expect(r.created.map((c) => c.kind)).toEqual(['subscription', 'infrastructure']);
    const [sub, infra] = st.invoices;
    expect(linesOf(sub.id).map((l) => l.kind)).toEqual(['plan']);
    expect(infra).toMatchObject({ kind: 'infrastructure', period_start: '2026-12-01', amount: 3000 });
    expect(linesOf(infra.id).map((l) => l.kind)).toEqual(['infrastructure']);

    const again = await billing.generateSubscriptionInvoices('2026-12', 'me');
    expect(again.created).toEqual([]);
    expect(again.skipped.map((s) => s.reason)).toEqual([expect.stringMatching(/already bills 2026-12/), expect.stringMatching(/^Infrastructure: .*already bills/)]);
    expect(st.invoices).toHaveLength(2);
  });

  it('usage: charges the GB above the allowance', async () => {
    st.billing = { ...DEFAULT_INFRA_BILLING, mode: 'usage', includedDbGb: 1, dbRatePerGb: 100, version: 1 };
    st.usage = { dbBytes: 3.5 * GB, fileBytes: null, asOf: '2026-12-01T00:00:00Z' };
    await billing.generateMonthlyInvoices(ORG, '2026-12', 'me');
    expect(linesOf(st.invoices[0].id).find((l) => l.kind === 'infrastructure')).toMatchObject({ quantity: 2.5, unitPrice: 100, amount: 250 });
  });

  it('usage without a reading: refuses the invoice rather than leave the charge out', async () => {
    st.billing = { ...DEFAULT_INFRA_BILLING, mode: 'usage', dbRatePerGb: 100, version: 1 };
    st.usage = { dbBytes: null, fileBytes: null, asOf: null };
    const r = await billing.generateMonthlyInvoices(ORG, '2026-12', 'me');
    expect(r.created).toEqual([]);
    expect(r.skipped[0].reason).toMatch(/Database storage usage isn’t available/);
    expect(st.invoices).toEqual([]);
  });

  it('a separate infrastructure invoice is refused for any other mode', async () => {
    st.billing = { ...DEFAULT_INFRA_BILLING, mode: 'monthly_addon', monthlyAmount: 3000, version: 1 };
    await expect(billing.generateInfrastructureInvoice(ORG, '2026-12', 'me')).rejects.toThrow(/isn’t billed separately/);
  });

  it('an unknown organization is refused', async () => {
    await expect(billing.generateMonthlyInvoices(OTHER, '2026-12', 'me')).rejects.toThrow(/not found/);
  });
});

describe('Platform route: infrastructure billing', () => {
  const req = (method: string, body?: unknown) =>
    new NextRequest(`http://localhost/api/platform/organizations/${ORG}/infrastructure-billing`, { method, body: body ? JSON.stringify(body) : undefined, headers: { 'Content-Type': 'application/json' } });
  const params = (id = ORG) => ({ params: Promise.resolve({ id }) });

  it('needs the billing permission', async () => {
    routeAuth.allow = false;
    expect((await route.GET(req('GET'), params())).status).toBe(403);
    expect((await route.PUT(req('PUT', { mode: 'included', version: 0 }), params())).status).toBe(403);
    expect(st.saved).toEqual([]);
  });

  it('GET returns the setting and the next invoices by component', async () => {
    st.billing = { ...DEFAULT_INFRA_BILLING, mode: 'separate', monthlyAmount: 3000, version: 2 };
    const data = await (await route.GET(req('GET'), params())).json();
    expect(data.preview.subscription.breakdown).toMatchObject({ base: 1000, infrastructure: 0, total: 1000 });
    expect(data.preview.separate.breakdown).toMatchObject({ infrastructure: 3000, total: 3000 });
  });

  it('PUT validates, saves at the expected version and audits', async () => {
    expect((await route.PUT(req('PUT', { mode: 'monthly_addon', version: 0 }), params())).status).toBe(400);
    expect((await route.PUT(req('PUT', { mode: 'monthly_addon', monthlyAmount: 10 }), params())).status).toBe(400);
    const ok = await route.PUT(req('PUT', { mode: 'monthly_addon', monthlyAmount: '2500', version: 0 }), params());
    expect(ok.status).toBe(200);
    expect(st.saved[0].input).toMatchObject({ mode: 'monthly_addon', monthlyAmount: 2500 });
    expect(routeAuth.audits).toEqual(['Infrastructure billing saved']);
  });

  it('PUT with a stale version is a conflict', async () => {
    st.billing = { ...DEFAULT_INFRA_BILLING, version: 3 };
    expect((await route.PUT(req('PUT', { mode: 'included', version: 2 }), params())).status).toBe(409);
  });

  it('an unknown organization is not found', async () => {
    expect((await route.GET(req('GET'), params(OTHER))).status).toBe(404);
  });
});
