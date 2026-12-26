import { describe, expect, it } from 'vitest';
import { boqToQuotation } from '../../lib/imd/quotation';
import { priceDesign, type PricingCatalogItem } from '../../lib/imd/pricing';
import { hashToken, TOKEN_RE } from '../../lib/imd/shareStore';
import { randomBytes } from 'crypto';

const sofa: PricingCatalogItem = { id: 's', name: 'Sofa', pricing_method: 'fixed', unit: 'nos', rate: 1000, gst_percent: 28 };
const table: PricingCatalogItem = { id: 't', name: 'Table', pricing_method: 'fixed', unit: 'nos', rate: 500, gst_percent: 18 };

describe('boqToQuotation', () => {
  it('groups by room and carries server totals exactly', () => {
    const boq = priceDesign(
      [
        { id: '1', room: 'Living', catalogItem: sofa, qty: 2, discount_percent: 10 },
        { id: '2', room: 'Dining', catalogItem: table, qty: 1 }
      ],
      [],
      { installationPercent: 5 }
    );
    const q = boqToQuotation(boq, 'Flat 4B');
    expect(q.products.map((p) => p.label)).toEqual(['Living', 'Dining', 'Services']);
    expect(q.products[0].lineItems[0]).toMatchObject({ qty: 2, rate: 1000, amount: 2000 });
    expect(q.products[0].lineItems[0].description).toContain('GST 28%');
    expect(q.total).toBe(boq.totals.grand_total);
    expect(q.subtotal - q.discountTotal + q.gstAmount).toBeCloseTo(q.total, 2);
  });
});

describe('share tokens', () => {
  it('32-byte base64url tokens match the format and hash to 64 hex chars', () => {
    const t = randomBytes(32).toString('base64url');
    expect(TOKEN_RE.test(t)).toBe(true);
    expect(hashToken(t)).toMatch(/^[0-9a-f]{64}$/);
    expect(TOKEN_RE.test('../etc')).toBe(false);
  });
});
