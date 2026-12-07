import { describe, expect, it } from 'vitest';
import { summarizeCost } from '../../lib/platform/costSummary';

const RATES = { dbInrPerGbMonth: 10, storageInrPerGbMonth: 2, emailInrPer1000: 8.5, usdToInr: 85, serverMonthlyInr: 2500, dbPlanMonthlyInr: 0 };
const GB = 1024 ** 3;

const row = {
  dbBytes: GB, dbRows: 12000, dbInr: 10,
  storageBytes: 5 * GB, storageFiles: 300, storageInr: 10,
  emails: 2000, emailInr: 17,
  aiUsd: 1, aiCalls: 40, aiTokens: 90000, aiInr: 85,
  records: 500, logins: 300, serverInr: 878,
  totalInr: 1000, revenueInr: 4999, revenueQuoted: false, marginInr: 3999
};

describe('summarizeCost', () => {
  it('lists every part with its share of the total', () => {
    const s = summarizeCost(row, RATES);
    expect(s.lines.map((l) => l.key)).toEqual(['database', 'storage', 'email', 'ai', 'server']);
    expect(s.lines.find((l) => l.key === 'server')?.sharePct).toBeCloseTo(87.8);
    expect(s.lines.reduce((n, l) => n + l.amountInr, 0)).toBeCloseTo(1000);
    expect(s.biggest?.key).toBe('server');
    expect(s.marginPct).toBeCloseTo((3999 / 4999) * 100);
  });

  it('explains the calculation in plain words', () => {
    const email = summarizeCost(row, RATES).lines.find((l) => l.key === 'email')!;
    expect(email.measured).toContain('2,000 emails');
    expect(email.formula).toBe('2,000 ÷ 1,000 × ₹8.5');
  });

  it('splits out the database plan share when there is a plan bill', () => {
    const s = summarizeCost({ ...row, dbInr: 60 }, { ...RATES, dbPlanMonthlyInr: 500 });
    const plan = s.lines.find((l) => l.key === 'databasePlan');
    expect(plan?.amountInr).toBeCloseTo(50);
    expect(s.lines.find((l) => l.key === 'database')?.amountInr).toBeCloseTo(10);
  });

  it('has no margin % without revenue', () => {
    expect(summarizeCost({ ...row, revenueInr: 0, marginInr: -1000 }, RATES).marginPct).toBeNull();
  });
});
