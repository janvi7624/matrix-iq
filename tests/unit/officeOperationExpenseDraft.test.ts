import { describe, it, expect, vi } from 'vitest';

// Same DB-free stub of the editable picklists as
// officeOperationExpenseValidation.test.ts: the built-in defaults.
vi.mock('../../lib/officeExpenseOptionStore', async () => {
  const { resolveExpenseOptions } = await import('../../lib/officeExpenseOptionResolve');
  return {
    getExpenseOptions: vi.fn(async () => resolveExpenseOptions(null)),
    invalidateExpenseOptionsCache: vi.fn()
  };
});

import { parseExpenseBody } from '../../lib/officeOperationExpenseValidation';

const today = '2026-12-04';

describe('parseExpenseBody — drafts', () => {
  it('an empty draft is accepted, with placeholders for the NOT NULL columns', async () => {
    const result = await parseExpenseBody({}, { draft: true, today });
    expect(result).toEqual({
      data: {
        date: today, office_location: '', usecase: '', usecase_detail: '', item_name: '',
        item_sub_names: [], item_qty: null, amount: 0, description: '', remarks: ''
      }
    });
  });

  it('the same body is refused when submitted', async () => {
    expect(await parseExpenseBody({})).toEqual({ error: 'Date is required' });
  });

  it('keeps what was filled in', async () => {
    const result = await parseExpenseBody({ date: '2026-11-30', officeLocation: 'Mumbai', amount: '250', description: ' tea ' }, { draft: true, today });
    expect(result).toMatchObject({ data: { date: '2026-11-30', office_location: 'Mumbai', amount: 250, description: 'tea' } });
  });

  it('still rejects values that are supplied but invalid', async () => {
    expect(await parseExpenseBody({ date: '30/11/2026' }, { draft: true, today })).toEqual({ error: 'Date is not a valid date' });
    expect(await parseExpenseBody({ officeLocation: 'Atlantis' }, { draft: true, today })).toEqual({ error: '"Atlantis" is not a valid office location' });
    expect(await parseExpenseBody({ usecase: 'Not a category' }, { draft: true, today })).toEqual({ error: '"Not a category" is not a valid category' });
    expect(await parseExpenseBody({ itemName: 'Not an item' }, { draft: true, today })).toEqual({ error: '"Not an item" is not a valid item' });
    expect(await parseExpenseBody({ amount: -5 }, { draft: true, today })).toEqual({ error: 'Amount must be a positive number' });
    expect(await parseExpenseBody({ amount: 'lots' }, { draft: true, today })).toEqual({ error: 'Amount must be a positive number' });
    expect(await parseExpenseBody({ itemQty: 0 }, { draft: true, today })).toEqual({ error: 'Item Qty must be greater than zero when provided' });
    expect(await parseExpenseBody({ remarks: 'x'.repeat(300) }, { draft: true, today })).toEqual({ error: 'One of the fields is too long' });
  });
});
