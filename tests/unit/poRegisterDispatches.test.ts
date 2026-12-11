import { describe, expect, it } from 'vitest';
import {
  PoDispatch,
  poDeliveredByModel,
  poDerivedStatus,
  poDispatchSummary,
  poDispatchedQty,
  poLineProgress,
  validatePoRegisterInput
} from '../../lib/poRegisterShared';

// The case this feature exists for: a 6-unit PO delivered 3 now, 3 later.
const SIX_LINES = [
  { category: '', model: 'QA_TEST_SPK', qty: 4, rate: 1000, note: '' },
  { category: '', model: 'QA_TEST_MIC', qty: 2, rate: 500, note: '' }
];

const dispatch = (over: Partial<PoDispatch>): PoDispatch => ({
  id: 'd1',
  date: '2026-12-01',
  tracking_id: '',
  carrier: '',
  items: [],
  invoice_number: '',
  note: '',
  ...over
});

const base = {
  po_date: '2026-11-01',
  po_number: 'QA_TEST_PO_1',
  customer_name: 'QA_TEST_CUSTOMER',
  line_items: SIX_LINES
};

describe('dispatch quantities', () => {
  it('totals units across every shipment', () => {
    const ds = [
      dispatch({ id: 'a', items: [{ model: 'QA_TEST_SPK', qty: 2 }, { model: 'QA_TEST_MIC', qty: 1 }] }),
      dispatch({ id: 'b', date: '2026-12-11', items: [{ model: 'QA_TEST_SPK', qty: 2 }] })
    ];
    expect(poDispatchedQty(ds)).toBe(5);
  });

  it('adds up the same product across shipments', () => {
    const ds = [
      dispatch({ id: 'a', items: [{ model: 'QA_TEST_SPK', qty: 3 }] }),
      dispatch({ id: 'b', date: '2026-12-11', items: [{ model: 'QA_TEST_SPK', qty: 1 }] })
    ];
    expect(poDeliveredByModel(ds).get('QA_TEST_SPK')).toBe(4);
  });

  it('reports ordered / delivered / pending per product', () => {
    const ds = [dispatch({ items: [{ model: 'QA_TEST_SPK', qty: 3 }] })];
    const rows = poLineProgress(SIX_LINES, ds);
    expect(rows).toEqual([
      { model: 'QA_TEST_SPK', ordered: 4, delivered: 3, pending: 1 },
      { model: 'QA_TEST_MIC', ordered: 2, delivered: 0, pending: 2 }
    ]);
  });

  it('never reports negative pending when more was shipped than ordered', () => {
    const ds = [dispatch({ items: [{ model: 'QA_TEST_MIC', qty: 5 }] })];
    expect(poLineProgress(SIX_LINES, ds).find((r) => r.model === 'QA_TEST_MIC')?.pending).toBe(0);
  });

  it('counts two lines of the same model once, with their qty summed', () => {
    const lines = [
      { category: '', model: 'QA_TEST_SPK', qty: 2, rate: 1, note: '' },
      { category: '', model: 'QA_TEST_SPK', qty: 3, rate: 1, note: '' }
    ];
    const rows = poLineProgress(lines, [dispatch({ items: [{ model: 'QA_TEST_SPK', qty: 1 }] })]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({ model: 'QA_TEST_SPK', ordered: 5, delivered: 1, pending: 4 });
  });
});

describe('the derived single-dispatch columns', () => {
  it('reports the LATEST shipment date, not the first', () => {
    const ds = [
      dispatch({ id: 'a', date: '2026-12-01', tracking_id: 'TRK-1', items: [{ model: 'QA_TEST_SPK', qty: 3 }] }),
      dispatch({ id: 'b', date: '2026-12-11', tracking_id: 'TRK-2', items: [{ model: 'QA_TEST_SPK', qty: 1 }] })
    ];
    expect(poDispatchSummary(ds)).toEqual({ dispatch_date: '2026-12-11', dispatch_qty: 4, latest_tracking_id: 'TRK-2' });
  });

  it('picks the latest by date even when the array is out of order', () => {
    const ds = [
      dispatch({ id: 'b', date: '2026-12-11', tracking_id: 'TRK-2', items: [{ model: 'QA_TEST_SPK', qty: 1 }] }),
      dispatch({ id: 'a', date: '2026-12-01', tracking_id: 'TRK-1', items: [{ model: 'QA_TEST_SPK', qty: 3 }] })
    ];
    expect(poDispatchSummary(ds).dispatch_date).toBe('2026-12-11');
  });

  it('is blank for a PO with no shipments, so a legacy row keeps its own values', () => {
    expect(poDispatchSummary([])).toEqual({ dispatch_date: null, dispatch_qty: null, latest_tracking_id: '' });
  });
});

describe('automatic order status', () => {
  const partial = [dispatch({ items: [{ model: 'QA_TEST_SPK', qty: 3 }] })];
  const whole = [dispatch({ items: [{ model: 'QA_TEST_SPK', qty: 4 }, { model: 'QA_TEST_MIC', qty: 2 }] })];

  it('goes Partially Dispatched part-way', () => {
    expect(poDerivedStatus('pending', 6, partial)).toBe('partially_dispatched');
  });

  it('goes Completed once everything has shipped', () => {
    expect(poDerivedStatus('partially_dispatched', 6, whole)).toBe('completed');
  });

  it('never overrides a cancelled order, even if part of it shipped', () => {
    expect(poDerivedStatus('cancelled', 6, partial)).toBe('cancelled');
  });

  it('cannot call a PO with no quantity complete', () => {
    expect(poDerivedStatus('pending', null, partial)).toBe('partially_dispatched');
  });

  it('falls back to pending when the last shipment is removed', () => {
    expect(poDerivedStatus('completed', 6, [])).toBe('pending');
  });

  it('leaves a hand-picked status alone when nothing has shipped', () => {
    expect(poDerivedStatus('in_progress', 6, [])).toBe('in_progress');
  });
});

describe('validation', () => {
  it('accepts two shipments and derives the summary columns from them', () => {
    const result = validatePoRegisterInput({
      ...base,
      order_status: 'pending',
      dispatch_date: '1999-01-01', // stale client value — must be overwritten
      dispatch_qty: 999,
      dispatches: [
        { id: 'a', date: '2026-12-01', tracking_id: 'TRK-1', items: [{ model: 'QA_TEST_SPK', qty: 3 }] },
        { id: 'b', date: '2026-12-11', tracking_id: 'TRK-2', items: [{ model: 'QA_TEST_SPK', qty: 1 }, { model: 'QA_TEST_MIC', qty: 2 }] }
      ]
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.dispatches).toHaveLength(2);
    expect(result.value.dispatch_date).toBe('2026-12-11');
    expect(result.value.dispatch_qty).toBe(6);
    expect(result.value.order_status).toBe('completed');
  });

  it('rejects shipping more than the PO qty', () => {
    const result = validatePoRegisterInput({
      ...base,
      dispatches: [{ id: 'a', date: '2026-12-01', items: [{ model: 'QA_TEST_SPK', qty: 99 }] }]
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain('more than the PO qty');
  });

  it('requires a dispatch date', () => {
    const result = validatePoRegisterInput({
      ...base,
      dispatches: [{ id: 'a', date: '', items: [{ model: 'QA_TEST_SPK', qty: 1 }] }]
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain('dispatch date');
  });

  it('rejects a shipment with no quantities rather than storing an empty one', () => {
    const result = validatePoRegisterInput({
      ...base,
      dispatches: [{ id: 'a', date: '2026-12-01', items: [{ model: 'QA_TEST_SPK', qty: 0 }] }]
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain('no quantities');
  });

  it('keeps the tracking id, carrier and per-shipment invoice', () => {
    const result = validatePoRegisterInput({
      ...base,
      dispatches: [
        { id: 'a', date: '2026-12-01', tracking_id: 'TRK-1', carrier: 'Blue Dart', invoice_number: 'INV-9', note: 'left dock', items: [{ model: 'QA_TEST_SPK', qty: 1 }] }
      ]
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.dispatches[0]).toMatchObject({
      tracking_id: 'TRK-1',
      carrier: 'Blue Dart',
      invoice_number: 'INV-9',
      note: 'left dock'
    });
  });

  it('stores shipments oldest first whatever order they arrive in', () => {
    const result = validatePoRegisterInput({
      ...base,
      dispatches: [
        { id: 'b', date: '2026-12-11', items: [{ model: 'QA_TEST_MIC', qty: 1 }] },
        { id: 'a', date: '2026-12-01', items: [{ model: 'QA_TEST_SPK', qty: 1 }] }
      ]
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.dispatches.map((d) => d.date)).toEqual(['2026-12-01', '2026-12-11']);
  });

  it('leaves a PO with no shipments exactly as it was, so older rows are untouched', () => {
    const result = validatePoRegisterInput({
      ...base,
      order_status: 'in_progress',
      dispatch_date: '2026-11-20',
      dispatch_qty: 2
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.dispatches).toEqual([]);
    expect(result.value.dispatch_date).toBe('2026-11-20');
    expect(result.value.dispatch_qty).toBe(2);
    expect(result.value.order_status).toBe('in_progress');
  });
});
