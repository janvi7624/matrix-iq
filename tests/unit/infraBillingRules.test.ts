import { describe, expect, it, vi } from 'vitest';
import {
  billBreakdown,
  DEFAULT_INFRA_BILLING,
  GB,
  infrastructureCharges,
  parseInfraBillingInput,
  type InfraBilling
} from '../../lib/platform/infraBillingRules';
import { InvoiceInputError, normalizeLine, type InvoiceLine } from '../../lib/platform/invoiceRules';
import { agingBucket, componentShares, monthsEnding, revenueReport, type RevenueInvoice } from '../../lib/platform/revenueRules';
import { clientInvoice, clientPayment, dateOnly } from '../../lib/platform/clientBilling';
import type { Invoice, Payment } from '../../lib/platform/billing';

// Phase 8 — infrastructure charges, bill components, revenue report and the
// client's view of billing (docs/enterprise-saas-audit.md §16). Pure.

// clientBilling's loaders read the store; these tests use only its pure parts.
vi.mock('../../lib/platform/billing', () => ({ findInvoice: vi.fn(), findPayment: vi.fn(), listInvoiceLines: vi.fn(), listInvoices: vi.fn(), listPayments: vi.fn() }));

const billing = (over: Partial<InfraBilling>): InfraBilling => ({ ...DEFAULT_INFRA_BILLING, version: 1, ...over });

describe('parseInfraBillingInput', () => {
  it('needs a known mode', () => {
    expect(() => parseInfraBillingInput({ mode: 'free' })).toThrow(InvoiceInputError);
    expect(() => parseInfraBillingInput({})).toThrow(/how infrastructure is charged/);
  });

  it('refuses negative, non-numeric and huge amounts', () => {
    expect(() => parseInfraBillingInput({ mode: 'monthly_addon', monthlyAmount: -5 })).toThrow(/0 or more/);
    expect(() => parseInfraBillingInput({ mode: 'monthly_addon', monthlyAmount: '12abc' })).toThrow(/0 or more/);
    expect(() => parseInfraBillingInput({ mode: 'monthly_addon', monthlyAmount: 1e9 })).toThrow(/too large/);
  });

  it('a monthly add-on or separate bill needs its amount', () => {
    expect(() => parseInfraBillingInput({ mode: 'monthly_addon', monthlyAmount: '' })).toThrow(/monthly amount/);
    expect(() => parseInfraBillingInput({ mode: 'separate', monthlyAmount: 0 })).toThrow(/monthly amount/);
    expect(parseInfraBillingInput({ mode: 'separate', monthlyAmount: '4999.999' }).monthlyAmount).toBe(5000);
  });

  it('usage billing needs a base or a rate', () => {
    expect(() => parseInfraBillingInput({ mode: 'usage', includedDbGb: 10 })).toThrow(/base amount or a rate/);
    expect(parseInfraBillingInput({ mode: 'usage', fileRatePerGb: '3' }).fileRatePerGb).toBe(3);
  });

  it('clears what the mode does not charge', () => {
    const inc = parseInfraBillingInput({ mode: 'included', monthlyAmount: 900, dbRatePerGb: 5, maintenanceMonthly: 200 });
    expect(inc).toMatchObject({ monthlyAmount: 0, dbRatePerGb: 0, maintenanceMonthly: 200 });
    const add = parseInfraBillingInput({ mode: 'monthly_addon', monthlyAmount: 900, includedDbGb: 4, dbRatePerGb: 5, fileRatePerGb: 2, includedFileGb: 1 });
    expect(add).toMatchObject({ monthlyAmount: 900, includedDbGb: 0, dbRatePerGb: 0, includedFileGb: 0, fileRatePerGb: 0 });
  });
});

describe('infrastructureCharges', () => {
  it('included: nothing charged, said so', () => {
    const c = infrastructureCharges(billing({ mode: 'included' }), null);
    expect(c).toEqual({ target: 'none', lines: [], included: true, problem: null });
  });

  it('included with maintenance: only the maintenance line, on the subscription invoice', () => {
    const c = infrastructureCharges(billing({ mode: 'included', maintenanceMonthly: 250 }), null);
    expect(c.target).toBe('subscription');
    expect(c.lines.map((l) => [l.kind, l.amount, l.recurring])).toEqual([['maintenance', 250, true]]);
  });

  it('monthly add-on: its own infrastructure line on the subscription invoice', () => {
    const c = infrastructureCharges(billing({ mode: 'monthly_addon', monthlyAmount: 3000, description: 'Mumbai DB' }), null);
    expect(c.target).toBe('subscription');
    expect(c.lines).toHaveLength(1);
    expect(c.lines[0]).toMatchObject({ kind: 'infrastructure', amount: 3000, recurring: true, sourceRef: 'infrastructure:base' });
    expect(c.lines[0].description).toContain('Mumbai DB');
  });

  it('separate: lines go to the separate invoice', () => {
    const c = infrastructureCharges(billing({ mode: 'separate', monthlyAmount: 3000, maintenanceMonthly: 500 }), null);
    expect(c.target).toBe('separate');
    expect(c.lines.map((l) => l.kind)).toEqual(['infrastructure', 'maintenance']);
  });

  it('usage: GB above the allowance × rate, database and files apart', () => {
    const b = billing({ mode: 'usage', monthlyAmount: 100, includedDbGb: 10, dbRatePerGb: 50, includedFileGb: 20, fileRatePerGb: 7 });
    const c = infrastructureCharges(b, { dbBytes: 12 * GB, fileBytes: 5 * GB, asOf: '2026-12-01T00:00:00Z' });
    expect(c.problem).toBeNull();
    expect(c.lines.map((l) => [l.sourceRef, l.quantity, l.unitPrice, l.amount])).toEqual([
      ['infrastructure:base', 1, 100, 100],
      ['infrastructure:db-usage', 2, 50, 100]
    ]);
  });

  it('usage FAILS CLOSED without a reading: a problem and no lines', () => {
    const b = billing({ mode: 'usage', monthlyAmount: 100, fileRatePerGb: 7 });
    for (const usage of [null, { dbBytes: 1, fileBytes: null, asOf: null }]) {
      const c = infrastructureCharges(b, usage);
      expect(c.lines).toEqual([]);
      expect(c.target).toBe('none');
      expect(c.problem).toMatch(/File storage usage/);
    }
  });

  it('usage with no rate on a part does not need that reading', () => {
    const c = infrastructureCharges(billing({ mode: 'usage', dbRatePerGb: 10 }), { dbBytes: 3 * GB, fileBytes: null, asOf: null });
    expect(c.problem).toBeNull();
    expect(c.lines[0]).toMatchObject({ quantity: 3, amount: 30 });
  });
});

describe('billBreakdown', () => {
  it('counts an installation line as one-time, in the breakdown and in the revenue report', () => {
    const line = { kind: 'other' as const, amount: 25000, sourceRef: 'installation:cloud' };
    expect(billBreakdown([line])).toMatchObject({ one_time: 25000, other: 0, total: 25000 });
    expect(componentShares({ kind: 'subscription' }, [line])).toEqual({ one_time: 1 });
  });
  it('sums lines into the brief §12 components', () => {
    const line = (kind: InvoiceLine['kind'], amount: number) => normalizeLine({ kind, description: kind, quantity: 1, unitPrice: amount, recurring: true, sourceRef: kind });
    const b = billBreakdown([line('plan', 1000), line('extra_employees', 200), line('addon', 300), line('module', 50), line('custom_module', 700), line('infrastructure', 3000), line('maintenance', 250), line('customization', 9000)]);
    expect(b).toMatchObject({ base: 1200, premium: 350, custom: 700, infrastructure: 3000, maintenance: 250, one_time: 9000, other: 0, total: 14500 });
  });
});

const inv = (over: Partial<RevenueInvoice>): RevenueInvoice => ({
  id: 'i1', organization_id: 'o1', organization_name: 'Acme', kind: 'subscription', status: 'issued',
  invoice_date: '2026-11-05', created_at: '2026-11-05', due_date: '2026-11-20', amount: 1000, total: 1180, amount_paid: 0, ...over
});

describe('revenueReport', () => {
  it('counts issued invoices ex GST, spreads the discount, skips drafts and void', () => {
    const r = revenueReport({
      invoices: [
        // Lines 1000 plan + 1000 infrastructure, discount 200 → taxable 1800.
        inv({ id: 'a', amount: 1800, total: 2124 }),
        inv({ id: 'd', status: 'draft', amount: 5000, total: 5900 }),
        inv({ id: 'v', status: 'void', amount: 7000, total: 8260 })
      ],
      lines: [
        { invoice_id: 'a', kind: 'plan', amount: 1000 },
        { invoice_id: 'a', kind: 'infrastructure', amount: 1000 },
        { invoice_id: 'd', kind: 'plan', amount: 5000 }
      ],
      payments: [],
      months: ['2026-11'],
      today: '2026-11-10'
    });
    expect(r.months[0].invoiced).toMatchObject({ base: 900, infrastructure: 900 });
    expect(r.totals.invoicedTotal).toBe(1800);
  });

  it('collected = verified payments ex GST, by month verified, split like the invoice', () => {
    const r = revenueReport({
      invoices: [inv({ id: 'a', status: 'partially_paid', amount: 1000, total: 1180, amount_paid: 590 })],
      lines: [{ invoice_id: 'a', kind: 'maintenance', amount: 1000 }],
      payments: [
        { invoice_id: 'a', amount: 590, status: 'verified', verified_at: '2026-12-02' },
        { invoice_id: 'a', amount: 590, status: 'pending', verified_at: null },
        { invoice_id: 'a', amount: 100, status: 'rejected', verified_at: '2026-12-02' }
      ],
      months: ['2026-11', '2026-12'],
      today: '2026-12-10'
    });
    expect(r.months.map((m) => m.collectedTotal)).toEqual([0, 500]);
    expect(r.months[1].collected.maintenance).toBe(500);
    expect(r.byOrg[0]).toMatchObject({ invoiced: 1000, collected: 500, outstanding: 590, overdue: 590 });
  });

  it('an invoice without lines counts to the component of its kind', () => {
    expect(componentShares({ kind: 'infrastructure' }, [])).toEqual({ infrastructure: 1 });
    expect(componentShares({ kind: 'customization' }, [])).toEqual({ one_time: 1 });
  });

  it('ages outstanding (incl. GST) by due date; paid invoices owe nothing', () => {
    const r = revenueReport({
      invoices: [
        inv({ id: 'a', due_date: '2026-12-20', total: 100 }),
        inv({ id: 'b', due_date: '2026-11-25', total: 200 }),
        inv({ id: 'c', due_date: '2026-09-01', total: 300 }),
        inv({ id: 'p', status: 'paid', due_date: '2026-01-01', total: 999, amount_paid: 999 })
      ],
      lines: [],
      payments: [],
      months: ['2026-12'],
      today: '2026-12-10'
    });
    expect(r.aging).toEqual({ current: 100, d1_30: 200, d31_60: 0, d61_90: 0, d90_plus: 300 });
    expect(r.outstandingTotal).toBe(600);
  });

  it('agingBucket edges', () => {
    expect(agingBucket(null, '2026-12-10')).toBe('current');
    expect(agingBucket('2026-12-10', '2026-12-10')).toBe('current');
    expect(agingBucket('2026-11-10', '2026-12-10')).toBe('d1_30');
    expect(agingBucket('2026-11-09', '2026-12-10')).toBe('d31_60');
    expect(agingBucket('2026-09-11', '2026-12-10')).toBe('d61_90');
    expect(agingBucket('2026-09-10', '2026-12-10')).toBe('d90_plus');
  });

  it('monthsEnding crosses the year', () => {
    expect(monthsEnding('2027-02', 4)).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
  });
});

describe('client view of billing', () => {
  const invoice = {
    id: 'i', number: 'MIQ-2026-0001', organization_id: 'o', organization_name: 'Acme', kind: 'subscription', customization_id: null, plan_id: 'pro',
    period_start: '2026-12-01', period_end: '2026-12-31', invoice_date: '2026-12-01', amount: 100, discount: 0, gst_rate: 18, gst_amount: 18,
    cgst_amount: 9, sgst_amount: 9, igst_amount: 0, total: 118, amount_paid: 0, status: 'issued', due_date: '2026-12-15', issued_at: 'x', paid_at: null,
    payment_ref: 'internal', notes: 'Thanks', seller: { name: 'NANTA TECH' }, buyer: { name: 'Acme' }, created_by: 'staff@nanta.example', created_at: 'x'
  } as unknown as Invoice;
  const payment = {
    id: 'p', invoice_id: 'i', invoice_number: 'MIQ-2026-0001', organization_id: 'o', organization_name: 'Acme', amount: 118, method: 'upi', reference: 'UTR1',
    paid_on: '2026-12-03', proof: { pathname: 'secret/path.pdf', name: 'x', size: 1, contentType: 'application/pdf' }, status: 'verified', notes: 'internal note',
    receipt_number: 'RCPT-2026-0001', recorded_by: 'staff@nanta.example', recorded_at: 'x', verified_by: 'boss@nanta.example', verified_at: new Date('2026-12-04T10:00:00Z'), rejected_reason: ''
  } as unknown as Payment;

  it('never shows drafts or rejected payments', () => {
    expect(clientInvoice({ ...invoice, status: 'draft' })).toBeNull();
    expect(clientPayment({ ...payment, status: 'rejected' })).toBeNull();
  });

  it('shows only what is printed — no staff, proof paths or internal notes', () => {
    const shown = JSON.stringify([clientInvoice(invoice), clientPayment(payment)]);
    for (const hidden of ['staff@nanta.example', 'boss@nanta.example', 'secret/path.pdf', 'internal note', 'payment_ref', 'created_by', 'organization_id']) {
      expect(shown).not.toContain(hidden);
    }
    expect(clientPayment(payment)).toMatchObject({ receipt_number: 'RCPT-2026-0001', verified_on: '2026-12-04' });
  });

  it('a pending payment has no receipt yet', () => {
    expect(clientPayment({ ...payment, status: 'pending', verified_at: null })).toMatchObject({ receipt_number: null, verified_on: null });
  });

  it('dateOnly takes a Date or a string', () => {
    expect(dateOnly(new Date('2026-12-04T10:00:00Z'))).toBe('2026-12-04');
    expect(dateOnly('2026-12-04T10:00:00.000Z')).toBe('2026-12-04');
  });
});

describe('client loaders stay inside the session organization', async () => {
  const store = await import('../../lib/platform/billing');
  const { loadClientBilling, loadClientInvoice, loadClientReceipt } = await import('../../lib/platform/clientBilling');
  const mine = { id: 'i-mine', organization_id: 'org-a', status: 'issued', seller: {}, buyer: {} } as unknown as Invoice;
  const theirs = { id: 'i-theirs', organization_id: 'org-b', status: 'issued', seller: {}, buyer: {} } as unknown as Invoice;
  const draft = { id: 'i-draft', organization_id: 'org-a', status: 'draft', seller: {}, buyer: {} } as unknown as Invoice;
  const pay = (over: Partial<Payment>) => ({ id: 'p', invoice_id: 'i-mine', organization_id: 'org-a', status: 'verified', receipt_number: 'R1', verified_at: '2026-12-01', ...over }) as Payment;

  it('another organization’s invoice or receipt is not found', async () => {
    vi.mocked(store.findInvoice).mockImplementation(async (id) => [mine, theirs, draft].find((i) => i.id === id) ?? null);
    vi.mocked(store.listInvoiceLines).mockResolvedValue([]);
    vi.mocked(store.listPayments).mockResolvedValue([]);
    expect(await loadClientInvoice('org-a', 'i-theirs')).toBeNull();
    expect(await loadClientInvoice('org-a', 'i-draft')).toBeNull();
    expect((await loadClientInvoice('org-a', 'i-mine'))?.invoice.id).toBe('i-mine');

    vi.mocked(store.findPayment).mockResolvedValueOnce(pay({ organization_id: 'org-b', invoice_id: 'i-theirs' }));
    expect(await loadClientReceipt('org-a', 'p')).toBeNull();
    // A payment row of another organization is refused on its own, whatever invoice it names.
    vi.mocked(store.findPayment).mockResolvedValueOnce(pay({ organization_id: 'org-b' }));
    expect(await loadClientReceipt('org-a', 'p')).toBeNull();
    vi.mocked(store.findPayment).mockResolvedValueOnce(pay({ status: 'pending', receipt_number: null }));
    expect(await loadClientReceipt('org-a', 'p')).toBeNull();
    vi.mocked(store.findPayment).mockResolvedValueOnce(pay({}));
    expect((await loadClientReceipt('org-a', 'p'))?.payment.receipt_number).toBe('R1');
  });

  it('the list asks for the session organization and drops drafts and foreign rows', async () => {
    vi.mocked(store.listInvoices).mockResolvedValue([mine, theirs, draft]);
    vi.mocked(store.listPayments).mockResolvedValue([pay({}), pay({ id: 'x', organization_id: 'org-b', invoice_id: 'i-theirs' }), pay({ id: 'y', invoice_id: 'i-draft' })]);
    const r = await loadClientBilling('org-a');
    expect(vi.mocked(store.listInvoices)).toHaveBeenCalledWith({ organizationId: 'org-a' });
    expect(r.invoices.map((i) => i.id)).toEqual(['i-mine']);
    expect(r.payments.map((p) => p.id)).toEqual(['p']);
  });
});
