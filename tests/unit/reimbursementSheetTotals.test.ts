import { beforeEach, describe, expect, it, vi } from 'vitest';

// The approval queue adds up every sheet's bills from one query. Each sheet
// must get exactly its own person's and month's bills.

const st = vi.hoisted(() => ({ sheets: [] as Record<string, unknown>[], entries: [] as Record<string, unknown>[], entryReads: 0, sheetWhere: null as unknown }));
vi.mock('../../lib/db', () => {
  const row = (r: Record<string, unknown>) => ({ get: (k: unknown) => (typeof k === 'string' ? r[k] : r) });
  return {
    isUuid: () => true,
    sequelize: {},
    db: {
      User: {},
      ReimbursementSheet: { findAll: async (o: { where: unknown }) => ((st.sheetWhere = o.where), st.sheets.map(row)) },
      Reimbursement: { findAll: async () => (st.entryReads++, st.entries.map(row)) }
    }
  };
});

import { Op } from 'sequelize';
import { reimbursementSheetStore } from '../../lib/reimbursementSheetStore';

const sheet = (id: string, created_by: string, year: number, month: number) => ({ id, created_by, year, month, status: 'submitted', creator: { username: created_by } });
const bill = (created_by: string, date: string, amount: unknown, is_admin_entry = false) => ({ created_by, date, amount, is_admin_entry });

beforeEach(() => {
  st.entryReads = 0;
});

describe('sheet totals in the approval queue', () => {
  it('keeps people and months apart, over a year end, without admin entries', async () => {
    st.sheets = [sheet('1', 'a', 2026, 12), sheet('2', 'a', 2027, 1), sheet('3', 'b', 2026, 12), sheet('4', 'b', 2027, 1)];
    st.entries = [
      bill('a', '2026-12-01', '100.10'),
      bill('a', '2026-12-31', '200.20'),
      bill('a', '2027-01-01', 50),
      bill('a', '2026-12-15', 9999, true),
      bill('b', '2026-12-05', '7.005')
    ];
    const got = await reimbursementSheetStore.listForReviewer('manager', '');
    expect(got.map((s) => [s.id, s.total_amount, s.entry_count])).toEqual([['1', 300.3, 2], ['2', 50, 1], ['3', 7.01, 1], ['4', 0, 0]]);
    expect(st.entryReads).toBe(1);
  });

  it('asks only for the statuses wanted, and reads no bills for an empty queue', async () => {
    st.sheets = [];
    expect(await reimbursementSheetStore.listForReviewer('accounts', '', ['hr_approved'])).toEqual([]);
    expect(st.sheetWhere).toEqual({ status: { [Op.in]: ['hr_approved'] } });
    expect(st.entryReads).toBe(0);
  });
});
