import { describe, expect, it, vi } from 'vitest';

// lib/platform/costs imports lib/db (a live Sequelize connection); everything
// tested here is pure, so the connection is stubbed out.
vi.mock('../../lib/db', () => ({ db: {}, sequelize: {}, isUuid: () => true }));

import { allocate, canEditCostRates, canViewCosts, computeCosts, currentMonth, parseMonth, planMonthlyRevenue, previousMonths } from '../../lib/platform/costs';
import { DEFAULT_COST_RATES, mergeCostRates, validateCostRates, type CostRates } from '../../lib/platform/settings';
import { assembleUsage, istDay, lastDays } from '../../lib/platform/usage';

const GB = 1024 ** 3;
const ZERO_RATES: CostRates = { dbInrPerGbMonth: 0, storageInrPerGbMonth: 0, emailInrPer1000: 0, usdToInr: 1, serverMonthlyInr: 0, dbPlanMonthlyInr: 0 };
const input = (over: Partial<Parameters<typeof computeCosts>[0][number]> = {}) => ({
  orgId: 'a', dbBytes: 0, storageBytes: 0, emails: 0, aiUsd: 0, activity: 0, revenueInr: 0, ...over
});

describe('month parsing', () => {
  it('parses YYYY-MM into an IST month range', () => {
    expect(parseMonth('2026-02')).toEqual({ month: '2026-02', start: '2026-02-01', end: '2026-03-01', days: 28, label: 'February 2026' });
    expect(parseMonth('2028-02')?.days).toBe(29);
  });
  it('rolls December into next January', () => {
    expect(parseMonth('2026-12')).toMatchObject({ start: '2026-12-01', end: '2027-01-01', days: 31 });
  });
  it('rejects anything else', () => {
    for (const bad of ['', '2026', '2026-13', '2026-00', '26-01', '2026-1', '2019-12', '2101-01', 'abcd-ef', null, undefined]) {
      expect(parseMonth(bad as string)).toBeNull();
    }
  });
  it('trims whitespace', () => {
    expect(parseMonth(' 2026-05 ')?.month).toBe('2026-05');
  });
  it('uses India time for the current month', () => {
    // 2026-11-30 20:00 UTC is already 1 December in India.
    expect(currentMonth(new Date('2026-11-30T20:00:00Z'))).toBe('2026-12');
    expect(currentMonth(new Date('2026-11-30T18:00:00Z'))).toBe('2026-11');
  });
  it('lists previous months across a year boundary', () => {
    expect(previousMonths('2027-02', 4)).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
    expect(previousMonths('bad', 3)).toEqual([]);
  });
});

describe('allocate', () => {
  it('splits proportionally and sums to the total', () => {
    const parts = allocate(1000, [1, 3, 0, 6]);
    expect(parts).toEqual([100, 300, 0, 600]);
    expect(parts.reduce((a, b) => a + b, 0)).toBeCloseTo(1000);
  });
  it('splits equally when nobody has any weight', () => {
    expect(allocate(90, [0, 0, 0])).toEqual([30, 30, 30]);
  });
  it('treats negative / non-finite weights as zero', () => {
    expect(allocate(100, [-5, Number.NaN, 1])).toEqual([0, 0, 100]);
  });
  it('allocates nothing for a zero bill or no orgs', () => {
    expect(allocate(0, [1, 2])).toEqual([0, 0]);
    expect(allocate(100, [])).toEqual([]);
  });
});

describe('computeCosts', () => {
  it('prices each usage line by its rate', () => {
    const rates: CostRates = { dbInrPerGbMonth: 10, storageInrPerGbMonth: 2, emailInrPer1000: 8, usdToInr: 85, serverMonthlyInr: 0, dbPlanMonthlyInr: 0 };
    const { perOrg } = computeCosts([input({ dbBytes: 2 * GB, storageBytes: 5 * GB, emails: 2500, aiUsd: 3 })], rates);
    expect(perOrg[0]).toMatchObject({ dbInr: 20, storageInr: 10, emailInr: 20, aiInr: 255, serverInr: 0, totalInr: 305 });
  });
  it('splits the server bill by activity and the DB plan by bytes', () => {
    const rates = { ...ZERO_RATES, serverMonthlyInr: 3000, dbPlanMonthlyInr: 1000 };
    const { perOrg, total } = computeCosts(
      [input({ orgId: 'a', activity: 200, dbBytes: 3 }), input({ orgId: 'b', activity: 100, dbBytes: 1 })],
      rates
    );
    expect(perOrg[0].serverInr).toBe(2000);
    expect(perOrg[1].serverInr).toBe(1000);
    expect(perOrg[0].dbInr).toBeCloseTo(750);
    expect(perOrg[1].dbInr).toBeCloseTo(250);
    expect(total.totalInr).toBeCloseTo(4000);
  });
  it('margin = revenue − cost, negative when cost exceeds revenue', () => {
    const rates = { ...ZERO_RATES, serverMonthlyInr: 6000 };
    const { perOrg, total } = computeCosts([input({ orgId: 'a', revenueInr: 4999 }), input({ orgId: 'b', revenueInr: 0 })], rates);
    expect(perOrg[0].marginInr).toBe(4999 - 3000);
    expect(perOrg[1].marginInr).toBe(-3000);
    expect(total.revenueInr).toBe(4999);
    expect(total.marginInr).toBe(4999 - 6000);
  });
});

describe('planMonthlyRevenue', () => {
  it('charges the monthly list price for billed statuses', () => {
    expect(planMonthlyRevenue('starter', 'active')).toEqual({ revenue: 4999, quoted: false });
    expect(planMonthlyRevenue('growth', 'past_due')).toEqual({ revenue: 14999, quoted: false });
  });
  it('trial, suspended and cancelled orgs pay nothing', () => {
    for (const status of ['trial', 'suspended', 'cancelled', 'deleted']) expect(planMonthlyRevenue('business', status).revenue).toBe(0);
  });
  it('flags quoted plans and ignores unknown ones', () => {
    expect(planMonthlyRevenue('enterprise', 'active')).toEqual({ revenue: 0, quoted: true });
    expect(planMonthlyRevenue('nope', 'active')).toEqual({ revenue: 0, quoted: false });
    expect(planMonthlyRevenue(null, 'active')).toEqual({ revenue: 0, quoted: false });
  });
});

describe('cost permissions', () => {
  it('owner / admin / billing see costs; support does not', () => {
    expect(['owner', 'admin', 'billing'].every((r) => canViewCosts(r as never))).toBe(true);
    expect(canViewCosts('support')).toBe(false);
  });
  it('only owner / admin edit rates', () => {
    expect(canEditCostRates('owner') && canEditCostRates('admin')).toBe(true);
    expect(canEditCostRates('billing') || canEditCostRates('support')).toBe(false);
  });
});

describe('cost rate settings validation', () => {
  it('accepts numbers and numeric strings', () => {
    const r = validateCostRates({ ...DEFAULT_COST_RATES, serverMonthlyInr: '4000', dbPlanMonthlyInr: 0 });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.rates.serverMonthlyInr).toBe(4000);
  });
  it('rejects missing, negative, non-numeric and absurd values', () => {
    const r = validateCostRates({ ...DEFAULT_COST_RATES, dbInrPerGbMonth: -1, storageInrPerGbMonth: 'abc', emailInrPer1000: undefined, serverMonthlyInr: 1e12 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(['dbInrPerGbMonth', 'emailInrPer1000', 'serverMonthlyInr', 'storageInrPerGbMonth']);
  });
  it('rejects a zero exchange rate and non-objects', () => {
    expect(validateCostRates({ ...DEFAULT_COST_RATES, usdToInr: 0 }).ok).toBe(false);
    expect(validateCostRates(null).ok).toBe(false);
    expect(validateCostRates([1, 2]).ok).toBe(false);
    expect(validateCostRates({ ...DEFAULT_COST_RATES, usdToInr: '' }).ok).toBe(false);
  });
  it('merges stored values over defaults, dropping invalid ones', () => {
    expect(mergeCostRates(null)).toEqual(DEFAULT_COST_RATES);
    expect(mergeCostRates({ usdToInr: 90, serverMonthlyInr: -5, emailInrPer1000: 'x' })).toEqual({ ...DEFAULT_COST_RATES, usdToInr: 90 });
  });
});

describe('usage assembly', () => {
  it('builds IST day windows', () => {
    expect(istDay(new Date('2026-12-06T19:00:00Z'))).toBe('2026-12-07');
    expect(lastDays(new Date('2026-12-07T06:00:00Z'), 3)).toEqual(['2026-12-05', '2026-12-06', '2026-12-07']);
  });

  it('finds top and unused modules per org and platform-wide use', () => {
    const days = ['2026-12-06', '2026-12-07'];
    const usage = assembleUsage({
      orgs: [
        { id: 'o1', name: 'One', slug: 'one', status: 'active', profile: { plan: 'starter' } },
        { id: 'o2', name: 'Two', slug: 'two', status: 'trial', profile: {} }
      ],
      modules: [
        { key: 'leads', table: 'leads', name: 'Leads' },
        { key: 'quotes', table: 'quotations', name: 'Quotations' },
        { key: 'ai', table: 'ai_runs', name: 'AI' }
      ],
      moduleRows: [
        { tbl: 'leads', org: 'o1', total: '50', recent: '10' },
        { tbl: 'quotations', org: 'o1', total: 5, recent: 0 },
        { tbl: 'ai_runs', org: 'o2', total: 3, recent: 3 },
        { tbl: 'unknown', org: 'o1', total: 1, recent: 1 }
      ],
      createdPerDay: [{ org: 'o1', day: '2026-12-07', n: '4' }, { org: 'o2', day: '2026-12-06', n: 1 }, { org: 'o1', day: '2026-11-01', n: 9 }],
      loginsPerDay: [{ org: 'o1', day: '2026-12-06', n: 2 }],
      employees: [
        { org: 'o1', dept: 'Sales', total: 3, a1: 1, a7: 2, a30: 3 },
        { org: 'o1', dept: 'Unassigned', total: 1, a1: 0, a7: 0, a30: 0 }
      ],
      days,
      warnings: [],
      generatedAt: '2026-12-07T00:00:00Z'
    });
    const one = usage.orgs[0];
    expect(one.employees).toMatchObject({ total: 4, active1d: 1, active7d: 2, active30d: 3 });
    expect(one.topModules).toEqual(['Leads']);
    expect(one.unusedModules).toEqual(['Quotations', 'AI']);
    expect(one.recordsLast30).toBe(10);
    expect(one.daily).toEqual([{ day: '2026-12-06', logins: 2, records: 0 }, { day: '2026-12-07', logins: 0, records: 4 }]);
    expect(usage.orgs[1].employees.total).toBe(0);
    expect(usage.orgs[1].unusedModules).toEqual(['Leads', 'Quotations']);
    expect(usage.modules.map((m) => [m.key, m.last30, m.orgsUsing])).toEqual([['leads', 10, 1], ['ai', 3, 1], ['quotes', 0, 0]]);
    expect(usage.totals).toMatchObject({ organizations: 2, employees: 4, recordsLast30: 13, loginsLast30: 2 });
    expect(usage.daily.map((d) => d.records)).toEqual([1, 4]);
  });
});
