import { describe, expect, it } from 'vitest';
import { billingSummary, canTransition, formatInvoiceNumber, invoiceTotals, parseInvoiceInput, InvoiceInputError, type Invoice } from '../../lib/platform/billing';
import { parsePlanInput, PlanInputError } from '../../lib/platform/planStore';
import { leavesNoActiveOwner } from '../../lib/platform/team';

describe('billing', () => {
  it('computes GST and total to the paisa', () => {
    expect(invoiceTotals(4999, 18)).toEqual({ gstAmount: 899.82, total: 5898.82 });
    expect(invoiceTotals(100, 0)).toEqual({ gstAmount: 0, total: 100 });
  });

  it('numbers invoices per year', () => {
    expect(formatInvoiceNumber(2026, 7)).toBe('MIQ-2026-0007');
  });

  it('only allows draft→issued→paid, and void before paid', () => {
    expect(canTransition('draft', 'issued')).toBe(true);
    expect(canTransition('issued', 'paid')).toBe(true);
    expect(canTransition('draft', 'paid')).toBe(false);
    expect(canTransition('paid', 'void')).toBe(false);
    expect(canTransition('void', 'issued')).toBe(false);
  });

  it('validates new invoices', () => {
    const ok = { organizationId: '11111111-1111-4111-8111-111111111111', periodStart: '2026-12-01', periodEnd: '2026-12-31', amount: 4999 };
    expect(parseInvoiceInput(ok).gstRate).toBe(18);
    expect(() => parseInvoiceInput({ ...ok, amount: 0 })).toThrow(InvoiceInputError);
    expect(() => parseInvoiceInput({ ...ok, periodEnd: '2026-11-01' })).toThrow(InvoiceInputError);
  });

  it('summarises outstanding, overdue and collected', () => {
    const inv = (o: Partial<Invoice>) => ({ total: 100, status: 'issued', due_date: null, paid_at: null, ...o }) as Invoice;
    const s = billingSummary([inv({ due_date: '2026-12-01' }), inv({ due_date: '2026-12-31' }), inv({ status: 'paid', paid_at: '2026-12-03T10:00:00Z' }), inv({ status: 'draft' })], '2026-12-07');
    expect(s).toEqual({ outstanding: 200, overdueCount: 1, paidThisMonth: 100, drafts: 1 });
  });
});

describe('plan editor input', () => {
  it('parses prices, limits (empty = unlimited) and known modules only', () => {
    const p = parsePlanInput({ id: 'pro', name: 'Pro', priceMonthly: '9999', priceYearly: '', modules: ['leads', 'nope'], limits: { users: '25', storageGb: '' }, trialDays: 14 }, true);
    expect(p.priceMonthly).toBe(9999);
    expect(p.priceYearly).toBeNull();
    expect(p.modules).toEqual(['leads']);
    expect(p.limits.users).toBe(25);
    expect(p.limits.storageGb).toBeNull();
  });

  it('rejects bad ids, prices and limits', () => {
    expect(() => parsePlanInput({ id: 'Pro Plan', name: 'x' }, true)).toThrow(PlanInputError);
    expect(() => parsePlanInput({ id: 'pro', name: 'x', priceMonthly: '-1' }, true)).toThrow(PlanInputError);
    expect(() => parsePlanInput({ id: 'pro', name: 'x', limits: { users: '2.5' } }, true)).toThrow(PlanInputError);
  });
});

describe('platform team', () => {
  const team = [
    { id: 'a', platform_role: 'owner' as const, status: 'active' as const },
    { id: 'b', platform_role: 'admin' as const, status: 'active' as const }
  ];
  it('never lets the last active owner go', () => {
    expect(leavesNoActiveOwner(team, 'a', { role: 'admin' })).toBe(true);
    expect(leavesNoActiveOwner(team, 'a', { status: 'inactive' })).toBe(true);
    expect(leavesNoActiveOwner(team, 'b', { role: 'owner' })).toBe(false);
    expect(leavesNoActiveOwner([...team, { id: 'c', platform_role: 'owner', status: 'active' }], 'a', { status: 'inactive' })).toBe(false);
  });
});
