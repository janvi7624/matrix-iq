import { describe, expect, it, vi, beforeEach } from 'vitest';

// A deal counts in the month of its PO DATE, not the month its quotation was
// typed. These tests exist because of a measured production hole: on
// 2026-12-11 a PO added on 10 Dec closed a project as won, but the rep's
// December achievement stayed ₹0 because the quotation behind it was created
// on 5 October — so the money had already been counted in a closed month.
// 4 of 10 qualifying quotations were in the wrong month that way.
//
// The fallback matters at least as much as the rule: a project can be closed
// as won with no PO row at all (the Installation route, or by hand). Those
// deals keep counting on their quotation date. Without that, 2 quotations
// worth ₹60,91,160 would have belonged to no period and vanished from every
// target.

const m = vi.hoisted(() => ({ query: vi.fn(), quotationFindAll: vi.fn(), userFindAll: vi.fn() }));

vi.mock('../../lib/db', () => ({
  db: { Quotation: { findAll: m.quotationFindAll }, User: { findAll: m.userFindAll } },
  sequelize: { query: m.query },
  isUuid: () => true
}));

import { computeAchievement, computeMonthlyAchievement } from '../../lib/salesAchievement';

const REP = 'aaaaaaaa-1111-4111-8111-111111111111';

/**
 * A Sequelize-ish row. It must honour BOTH call styles the module uses:
 * .get({ plain: true }) for whole rows, and .get('name') / .get('id') in
 * fetchNameToId — a helper that ignored the key silently produced a broken
 * name->id map and made the attribution test fail for the wrong reason.
 */
const row = (plain: Record<string, unknown>) =>
  ({ get: (key?: unknown) => (typeof key === 'string' ? plain[key] : plain) }) as never;

const quotation = (id: string, total: number, createdAt: string) =>
  row({ id, total, created_at: createdAt, createdAt: new Date(createdAt), prepared_by_user_id: REP, prepared_by: 'QA_TEST_REP' });

beforeEach(() => {
  m.query.mockReset();
  m.quotationFindAll.mockReset();
  m.userFindAll.mockReset();
  m.userFindAll.mockResolvedValue([row({ id: REP, name: 'QA_TEST_REP' })]);
});

describe('the qualifying query', () => {
  it('buckets on the earliest PO date, falling back to the quotation date', async () => {
    m.query.mockResolvedValue([]);
    await computeAchievement(REP, '2026-12-01', '2026-12-31');
    const sql = String(m.query.mock.calls[0][0]);
    // MIN, not MAX: the first PO closed the deal — a later amendment PO must
    // not drag it forward into a new month.
    expect(sql).toContain('MIN(po.po_date)');
    expect(sql).not.toContain('MAX(po.po_date)');
    // The fallback, without which no-PO deals would belong to no period.
    expect(sql).toContain('COALESCE');
    expect(sql).toContain('q.created_at');
    // Still only approved quotations on won projects.
    expect(sql).toContain("q.status = 'approved'");
    expect(sql).toContain("p.status = 'won'");
    // Soft-deleted POs must not decide the month.
    expect(sql).toContain('po.deleted_at IS NULL');
  });

  it('asks for the period it was given, end-exclusive', async () => {
    m.query.mockResolvedValue([]);
    await computeAchievement(REP, '2026-12-01', '2026-12-31');
    const opts = m.query.mock.calls[0][1] as { replacements: Record<string, string> };
    expect(opts.replacements.periodStart).toBe('2026-12-01');
    // Exclusive, so a PO dated 31 Dec still counts in December.
    expect(opts.replacements.periodEndExclusive).toBe('2027-01-01');
  });

  it('does not load any quotation rows when the period has none', async () => {
    m.query.mockResolvedValue([]);
    const result = await computeAchievement(REP, '2026-12-01', '2026-12-31');
    expect(result.achievedAmount).toBe(0);
    expect(m.quotationFindAll).not.toHaveBeenCalled();
  });
});

describe('achievement for a period', () => {
  it('counts a December PO even though the quotation was raised in October', async () => {
    // The exact shape of the reported bug.
    m.query.mockResolvedValue([{ id: 'q1', effective_date: '2026-12-10' }]);
    m.quotationFindAll.mockResolvedValue([quotation('q1', 111510, '2026-10-05T00:00:00Z')]);

    const result = await computeAchievement(REP, '2026-12-01', '2026-12-31');
    expect(result.achievedAmount).toBe(111510);
    expect(result.qualifyingQuotationIds).toEqual(['q1']);
  });

  it('still attributes to whoever prepared the quotation, not whoever filed it', async () => {
    m.query.mockResolvedValue([{ id: 'q1', effective_date: '2026-12-10' }]);
    m.quotationFindAll.mockResolvedValue([
      row({ id: 'q1', total: 5000, prepared_by_user_id: null, prepared_by: 'QA_TEST_REP', created_by: 'ops-account' })
    ]);
    const result = await computeAchievement(REP, '2026-12-01', '2026-12-31');
    expect(result.achievedAmount).toBe(5000);
  });

  it('ignores a quotation prepared by somebody else', async () => {
    m.query.mockResolvedValue([{ id: 'q1', effective_date: '2026-12-10' }]);
    m.quotationFindAll.mockResolvedValue([
      row({ id: 'q1', total: 5000, prepared_by_user_id: 'bbbbbbbb-2222-4222-8222-222222222222' })
    ]);
    const result = await computeAchievement(REP, '2026-12-01', '2026-12-31');
    expect(result.achievedAmount).toBe(0);
  });
});

describe('the monthly series', () => {
  const MONTHS = [
    { key: '2026-10', periodStart: '2026-10-01', periodEnd: '2026-10-31' },
    { key: '2026-11', periodStart: '2026-11-01', periodEnd: '2026-11-30' },
    { key: '2026-12', periodStart: '2026-12-01', periodEnd: '2026-12-31' }
  ];

  it('puts each deal in its PO month, not its quotation month', async () => {
    m.query.mockResolvedValue([
      { id: 'q1', effective_date: '2026-12-10' }, // quoted in October
      { id: 'q2', effective_date: '2026-11-27' }
    ]);
    m.quotationFindAll.mockResolvedValue([
      quotation('q1', 111510, '2026-10-05T00:00:00Z'),
      quotation('q2', 153400, '2026-11-25T00:00:00Z')
    ]);

    const buckets = await computeMonthlyAchievement(REP, MONTHS);
    expect(buckets).toEqual({ '2026-10': 0, '2026-11': 153400, '2026-12': 111510 });
  });

  it('buckets a no-PO deal by its quotation date, so it is never lost', async () => {
    // effective_date == the created_at, which is what the SQL COALESCE does.
    m.query.mockResolvedValue([{ id: 'q1', effective_date: '2026-11-15' }]);
    m.quotationFindAll.mockResolvedValue([quotation('q1', 6091160, '2026-11-15T00:00:00Z')]);

    const buckets = await computeMonthlyAchievement(REP, MONTHS);
    expect(buckets['2026-11']).toBe(6091160);
  });

  it('drops nothing: the buckets sum to the full qualifying total', async () => {
    m.query.mockResolvedValue([
      { id: 'q1', effective_date: '2026-10-02' },
      { id: 'q2', effective_date: '2026-11-27' },
      { id: 'q3', effective_date: '2026-12-10' }
    ]);
    m.quotationFindAll.mockResolvedValue([
      quotation('q1', 100, '2026-09-01T00:00:00Z'),
      quotation('q2', 200, '2026-09-02T00:00:00Z'),
      quotation('q3', 300, '2026-09-03T00:00:00Z')
    ]);

    const buckets = await computeMonthlyAchievement(REP, MONTHS);
    expect(Object.values(buckets).reduce((a, b) => a + b, 0)).toBe(600);
  });

  it('leaves a month at zero rather than guessing when a date is missing', async () => {
    m.query.mockResolvedValue([{ id: 'q1', effective_date: '' }]);
    m.quotationFindAll.mockResolvedValue([quotation('q1', 999, '2026-12-01T00:00:00Z')]);
    const buckets = await computeMonthlyAchievement(REP, MONTHS);
    expect(buckets).toEqual({ '2026-10': 0, '2026-11': 0, '2026-12': 0 });
  });
});
