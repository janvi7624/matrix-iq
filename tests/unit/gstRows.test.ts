import { describe, expect, it } from 'vitest';
import { gstRows } from '../../lib/gstRows';
import { boqToQuotation } from '../../lib/imd/quotation';
import { priceDesign, type PricingCatalogItem } from '../../lib/imd/pricing';
import { flattenStoredProductGroups, parseStoredProductGroups } from '../../lib/quotationProductGroups';
import type { LineItem } from '../../lib/types';

const item = (id: string, rate: number, gst_percent: number): PricingCatalogItem => ({ id, name: id, pricing_method: 'fixed', unit: 'nos', rate, gst_percent });
const line = (description: string, extra: Partial<LineItem> = {}): LineItem => ({ description, qty: 1, rate: 100, amount: 100, unit: 'nos', ...extra });

// Price → save as JSON → read back, as a re-download does.
function saved(items: PricingCatalogItem[], settings = {}) {
  const boq = priceDesign(items.map((c, i) => ({ id: String(i), room: `Room ${i % 2}`, catalogItem: c, qty: 1 })), [], settings);
  const q = boqToQuotation(boq, 'D');
  return { boq, q, lines: flattenStoredProductGroups(parseStoredProductGroups(JSON.stringify(q.products))).lineItems };
}

describe('gstRows', () => {
  it('ordinary quotation: one 18% row with the stored amount', () => {
    expect(gstRows([line('Camera'), line('Cable')], 36)).toEqual([{ label: 'GST (18%)', amount: 36 }]);
  });

  it('mixed interior quotation: one row per rate, matching the BOQ, discounts and installation included', () => {
    const { boq, q, lines } = saved([item('a', 1000, 18), item('b', 333.33, 12), item('c', 777.77, 5)], { discountPercent: 10, installationPercent: 5 });
    const rows = gstRows(lines, q.gstAmount);
    expect(rows.map((r) => r.label)).toEqual(['GST (5%)', 'GST (12%)', 'GST (18%)']);
    rows.forEach((r) => expect(r.amount).toBeCloseTo(boq.totals.gst_by_rate[r.label.match(/\d+/)![0]], 2));
    expect(rows.reduce((s, r) => s + r.amount, 0)).toBeCloseTo(q.gstAmount, 2);
  });

  it('single-rate interior quotation: its own rate', () => {
    const a = saved([item('a', 1000, 12), item('b', 500, 12)]);
    expect(gstRows(a.lines, a.q.gstAmount)).toEqual([{ label: 'GST (12%)', amount: 180 }]);
    const b = saved([item('a', 1000, 18)]);
    expect(gstRows(b.lines, b.q.gstAmount)).toEqual([{ label: 'GST (18%)', amount: 180 }]);
  });

  it('interior quotation saved without line rates: no rate claimed when a line is not 18%', () => {
    expect(gstRows([line('Wardrobe'), line('Table — 450 mm · GST 12%')], 30)).toEqual([{ label: 'GST', amount: 30 }]);
  });

  it('line GST that does not add up to the charged GST is not split', () => {
    const lines = [line('a', { gstPercent: 18, gstAmount: 18 }), line('b', { gstPercent: 12, gstAmount: 12 })];
    expect(gstRows(lines, 25)).toEqual([{ label: 'GST', amount: 25 }]);
  });
});
