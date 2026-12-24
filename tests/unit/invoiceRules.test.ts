import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  billingOverview,
  canTransition,
  computeInvoiceTotals,
  InvoiceInputError,
  monthPeriod,
  normalizeLine,
  ONE_TIME_LINE_KINDS,
  parseManualInvoiceInput,
  parsePaymentInput,
  statusAfterPayments,
  subscriptionLines,
  type RecurringCustomizationFee
} from '../../lib/platform/invoiceRules';
import { orgMonthlyBill } from '../../lib/platform/pricingShared';

const ORG = '11111111-1111-4111-8111-111111111111';

// Growth ₹9,999/month, 10 employees included, 2 add-ons — the brief's example (§12).
const bill = orgMonthlyBill({
  plan: { price_monthly: 9999, included_users: 10, extra_user_price: 199, modules: ['leads', 'quotations'] },
  addOns: [{ key: 'expenses', priceMonthly: 1000 }, { key: 'tms', priceMonthly: 1000 }],
  employees: 10
});

const assetManagement = (o: Partial<RecurringCustomizationFee> = {}): RecurringCustomizationFee => ({
  requestId: 'c1',
  number: 'CR-2026-0001',
  title: 'Asset Management',
  status: 'COMPLETED',
  recurringFee: 0,
  maintenanceFee: 0,
  moduleKey: 'asset-mgmt',
  ...o
});

describe('one-time customization fees never recur', () => {
  it('a subscription invoice is plan + add-ons only; the ₹35,000 development fee is not on it', () => {
    const lines = subscriptionLines({ planName: 'Growth', bill, addOnNames: new Map([['expenses', 'Expenses'], ['tms', 'TMS']]), grants: [], customizations: [assetManagement()] });
    expect(lines.map((l) => [l.kind, l.amount])).toEqual([
      ['plan', 9999],
      ['addon', 1000],
      ['addon', 1000]
    ]);
    expect(lines.reduce((n, l) => n + l.amount, 0)).toBe(11999);
    expect(lines.every((l) => l.recurring)).toBe(true);
    expect(lines.some((l) => (ONE_TIME_LINE_KINDS as readonly string[]).includes(l.kind))).toBe(false);
  });

  it('the subscription generator has no input through which a one-time fee could enter', () => {
    // RecurringCustomizationFee carries only recurring / maintenance amounts.
    const keys = Object.keys(assetManagement());
    expect(keys).not.toContain('oneTimeFee');
    expect(keys).not.toContain('discount');
  });

  it('every month is the same: generating again never adds a one-time line', () => {
    const input = { planName: 'Growth', bill, addOnNames: new Map<string, string>(), grants: [], customizations: [assetManagement()] };
    expect(subscriptionLines(input)).toEqual(subscriptionLines(input));
  });

  it('a one-time line is forced non-recurring whatever the caller says', () => {
    for (const kind of ONE_TIME_LINE_KINDS) {
      expect(normalizeLine({ kind, description: 'x', quantity: 1, unitPrice: 35000, recurring: true, sourceRef: '' }).recurring).toBe(false);
    }
  });

  it('the database refuses a recurring one-time line too (CHECK in the migration)', () => {
    const sql = readFileSync(join(__dirname, '../../db/migrations/20261218100000-platform-customizations-billing.js'), 'utf8');
    expect(sql).toMatch(/platform_invoice_lines_one_time_check CHECK \(kind NOT IN \('customization','milestone'\) OR recurring = false\)/);
  });

  it('a manual invoice cannot carry customization or milestone lines', () => {
    expect(() => parseManualInvoiceInput({ organizationId: ORG, kind: 'customization', lines: [{ description: 'x', unitPrice: 1 }] })).toThrow(InvoiceInputError);
    expect(() => parseManualInvoiceInput({ organizationId: ORG, kind: 'other', lines: [{ kind: 'milestone', description: 'x', unitPrice: 1 }] })).toThrow(InvoiceInputError);
  });
});

describe('agreed recurring customization fees', () => {
  it('are billed only when set and only once delivered', () => {
    const base = { planName: 'Growth', bill, addOnNames: new Map<string, string>(), grants: [] };
    expect(subscriptionLines({ ...base, customizations: [assetManagement({ recurringFee: 500, status: 'IN_DEVELOPMENT' })] }).some((l) => l.kind === 'custom_module')).toBe(false);
    const delivered = subscriptionLines({ ...base, customizations: [assetManagement({ recurringFee: 500, maintenanceFee: 250, status: 'DEPLOYED' })] });
    expect(delivered.filter((l) => l.kind === 'custom_module').map((l) => l.amount)).toEqual([500]);
    expect(delivered.filter((l) => l.kind === 'maintenance').map((l) => l.amount)).toEqual([250]);
  });

  it('a module billed through its customization is not billed again as a priced grant', () => {
    const lines = subscriptionLines({
      planName: 'Growth',
      bill,
      addOnNames: new Map(),
      grants: [{ moduleKey: 'asset-mgmt', moduleName: 'Assets', priceMonthly: 500, source: 'custom' }, { moduleKey: 'other', moduleName: 'Other', priceMonthly: 300, source: 'assigned' }],
      customizations: [assetManagement({ recurringFee: 500 })]
    });
    expect(lines.filter((l) => l.kind === 'module').map((l) => l.sourceRef)).toEqual(['module:other']);
    expect(lines.filter((l) => l.kind === 'custom_module')).toHaveLength(1);
  });

  it('extra employees above the plan are a line of their own', () => {
    const big = orgMonthlyBill({ plan: { price_monthly: 9999, included_users: 10, extra_user_price: 199, modules: [] }, employees: 13 });
    const line = subscriptionLines({ planName: 'Growth', bill: big, addOnNames: new Map(), grants: [], customizations: [] }).find((l) => l.kind === 'extra_employees');
    expect(line).toMatchObject({ quantity: 3, unitPrice: 199, amount: 597 });
  });

  it('a quoted plan contributes no plan line', () => {
    const quoted = orgMonthlyBill({ plan: { price_monthly: null, included_users: null, extra_user_price: null, modules: [] }, employees: 5 });
    expect(subscriptionLines({ planName: 'Enterprise', bill: quoted, addOnNames: new Map(), grants: [], customizations: [] })).toEqual([]);
  });
});

describe('invoice totals and status', () => {
  const lines = [normalizeLine({ kind: 'customization', description: 'Assets', quantity: 1, unitPrice: 35000, recurring: false, sourceRef: '' })];

  it('discount comes off before GST; same state splits CGST/SGST', () => {
    const t = computeInvoiceTotals(lines, 5000, 18, '27', '27');
    expect(t).toMatchObject({ subtotal: 35000, discount: 5000, taxable: 30000, cgst: 2700, sgst: 2700, igst: 0, gst: 5400, total: 35400 });
  });

  it('another state is IGST', () => {
    expect(computeInvoiceTotals(lines, 0, 18, '27', '29')).toMatchObject({ igst: 6300, cgst: 0, sgst: 0, total: 41300, interState: true });
  });

  it('a discount larger than the invoice is capped', () => {
    expect(computeInvoiceTotals(lines, 99999, 18, '27', '27').taxable).toBe(0);
  });

  it('payments move issued → partly paid → paid; nothing reopens a paid or void invoice', () => {
    expect(statusAfterPayments('issued', 1000, 0)).toBe('issued');
    expect(statusAfterPayments('issued', 1000, 400)).toBe('partially_paid');
    expect(statusAfterPayments('partially_paid', 1000, 1000)).toBe('paid');
    expect(statusAfterPayments('draft', 1000, 1000)).toBe('draft');
    expect(statusAfterPayments('void', 1000, 1000)).toBe('void');
    expect(canTransition('partially_paid', 'void')).toBe(false);
    expect(canTransition('partially_paid', 'paid')).toBe(true);
    expect(canTransition('paid', 'issued')).toBe(false);
  });
});

describe('offline payments', () => {
  const ok = { amount: '1000', method: 'upi', reference: '4123 5678', paidOn: '2026-12-10' };

  it('needs a UTR / UPI / cheque reference for those methods', () => {
    expect(parsePaymentInput(ok, 5000, '2026-12-17')).toMatchObject({ amount: 1000, method: 'upi' });
    expect(() => parsePaymentInput({ ...ok, reference: '' }, 5000, '2026-12-17')).toThrow(/UPI transaction ID/);
    expect(parsePaymentInput({ ...ok, method: 'cash', reference: '' }, 5000, '2026-12-17').method).toBe('cash');
  });

  it('refuses more than is due, a future date, and an unknown method', () => {
    expect(() => parsePaymentInput(ok, 999, '2026-12-17')).toThrow(/still due/);
    expect(() => parsePaymentInput({ ...ok, paidOn: '2026-12-18' }, 5000, '2026-12-17')).toThrow(InvoiceInputError);
    expect(() => parsePaymentInput({ ...ok, method: 'card' }, 5000, '2026-12-17')).toThrow(InvoiceInputError);
  });
});

describe('manual invoices', () => {
  it('accepts lines, or the older single amount', () => {
    const fromLines = parseManualInvoiceInput({ organizationId: ORG, kind: 'infrastructure', lines: [{ description: 'Dedicated DB', quantity: 1, unitPrice: 2500 }] });
    expect(fromLines.lines[0]).toMatchObject({ kind: 'infrastructure', amount: 2500, recurring: false });
    const legacy = parseManualInvoiceInput({ organizationId: ORG, periodStart: '2026-12-01', periodEnd: '2026-12-31', amount: 4999 });
    expect(legacy.kind).toBe('subscription');
    expect(legacy.lines[0]).toMatchObject({ amount: 4999, recurring: true });
  });

  it('a subscription invoice needs its period; other kinds may omit it', () => {
    expect(() => parseManualInvoiceInput({ organizationId: ORG, kind: 'subscription', lines: [{ description: 'x', unitPrice: 1 }] })).toThrow(/period/);
    expect(parseManualInvoiceInput({ organizationId: ORG, kind: 'other', lines: [{ description: 'x', unitPrice: 1 }] }).periodStart).toBeNull();
  });

  it('months', () => {
    expect(monthPeriod('2026-02')).toEqual({ start: '2026-02-01', end: '2026-02-28' });
    expect(() => monthPeriod('2026-13')).toThrow(InvoiceInputError);
  });
});

describe('billing overview', () => {
  it('outstanding is what is still unpaid on open invoices; collected counts verified payments', () => {
    const s = billingOverview(
      [
        { status: 'issued', total: 1000, amount_paid: 0, due_date: '2026-12-01' },
        { status: 'partially_paid', total: 1000, amount_paid: 400, due_date: '2026-12-31' },
        { status: 'paid', total: 500, amount_paid: 500, due_date: null },
        { status: 'draft', total: 100, amount_paid: 0, due_date: null }
      ],
      [
        { status: 'verified', amount: 400, verified_at: '2026-12-05T10:00:00Z' },
        { status: 'verified', amount: 500, verified_at: '2026-11-05T10:00:00Z' },
        { status: 'pending', amount: 100, verified_at: null }
      ],
      '2026-12-17'
    );
    expect(s).toEqual({ outstanding: 1600, overdueCount: 1, paidThisMonth: 400, drafts: 1, toVerify: 1 });
  });
});
