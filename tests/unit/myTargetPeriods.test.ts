import { beforeEach, describe, expect, it, vi } from 'vitest';

// "My Target" reads deals, staff names and targets once for all its periods.
// Every period must still get exactly the deals it got from its own read.

const m = vi.hoisted(() => ({ query: vi.fn(), quotations: vi.fn(), users: vi.fn(), targets: vi.fn(), productCount: vi.fn(), products: vi.fn() }));
vi.mock('../../lib/db', () => ({
  db: {
    Sequelize: { Op: { or: Symbol('or') } },
    Quotation: { findAll: m.quotations },
    User: { findAll: m.users },
    SalesTarget: { findAll: m.targets },
    Product: { count: m.productCount, findAll: m.products }
  },
  sequelize: { query: m.query },
  isUuid: () => true
}));

import { computeAchievementsByPeriod } from '../../lib/salesAchievement';
import { findSalesTargets } from '../../lib/salesTargetStore';
import { canUseProductManagerModule } from '../../lib/productManagerStore';

const row = (plain: Record<string, unknown>) => ({ get: (k?: unknown) => (typeof k === 'string' ? plain[k] : plain) });
const MONTH = { periodStart: '2026-12-01', periodEnd: '2026-12-31' };
const QUARTER = { periodStart: '2026-10-01', periodEnd: '2026-12-31' };
const YEAR = { periodStart: '2026-04-01', periodEnd: '2027-03-31' };

beforeEach(() => Object.values(m).forEach((f) => f.mockReset()));

describe('achievement for several periods', () => {
  it('puts each deal in the right periods and person, from one read', async () => {
    const deals = [
      ['first-day', '2026-12-01', 1, 'a'],
      ['last-day', '2026-12-31', 10, 'a'],
      ['before-month', '2026-11-30', 100, 'a'],
      ['before-quarter', '2026-09-30', 1000, 'a'],
      ['next-year', '2027-01-01', 10000, 'a'],
      ['colleague', '2026-12-10', 7, 'b'],
      ['stranger', '2026-12-10', 5, 'z']
    ] as const;
    m.query.mockResolvedValue(deals.map(([id, effective_date]) => ({ id, effective_date })));
    // One deal is credited through the name on it, not a user id.
    m.quotations.mockResolvedValue(deals.map(([id, , total, who]) => row({ id, total, prepared_by_user_id: id === 'last-day' ? null : who, prepared_by: 'Asha' })));
    m.users.mockResolvedValue([row({ id: 'a', name: 'Asha' })]);

    const got = await computeAchievementsByPeriod(['a', 'b'], [MONTH, QUARTER, YEAR]);
    expect(got.map((p) => [p.a.achievedAmount, p.b.achievedAmount])).toEqual([[11, 7], [111, 7], [11111, 7]]);
    expect(got[0].a.qualifyingQuotationIds).toEqual(['first-day', 'last-day']);
    expect(got[0].z).toBeUndefined();
    expect([m.query, m.quotations, m.users].map((f) => f.mock.calls.length)).toEqual([1, 1, 1]);
    expect(m.query.mock.calls[0][1].replacements).toMatchObject({ periodStart: '2026-04-01', periodEndExclusive: '2027-04-01' });
  });

  it('gives zeroes when nothing was won', async () => {
    m.query.mockResolvedValue([]);
    m.users.mockResolvedValue([]);
    expect(await computeAchievementsByPeriod(['a'], [MONTH])).toEqual([{ a: { employeeId: 'a', achievedAmount: 0, qualifyingQuotationIds: [] } }]);
  });
});

describe('targets for several periods', () => {
  it('match on both type and start, and leave gaps empty', async () => {
    // The quarter and the month can start on the same day.
    m.targets.mockResolvedValue([row({ id: 't', employee_id: 'a', period_type: 'quarterly', period_start: '2026-10-01', target_amount: 500 })]);
    const got = await findSalesTargets('a', [{ periodType: 'monthly', periodStart: '2026-10-01' }, { periodType: 'quarterly', periodStart: '2026-10-01' }]);
    expect(got.map((t) => t?.targetAmount)).toEqual([undefined, 500]);
  });
});

describe('the My Products tile for an admin', () => {
  it('shows when any product exists, without loading them', async () => {
    m.productCount.mockResolvedValueOnce(3).mockResolvedValueOnce(0);
    expect([await canUseProductManagerModule('a', true), await canUseProductManagerModule('a', true)]).toEqual([true, false]);
    expect(m.products).not.toHaveBeenCalled();
  });
});
