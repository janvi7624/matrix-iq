import { describe, expect, it } from 'vitest';
import { boqToQuotation } from '../../lib/imd/quotation';
import { priceDesign, type PricingCatalogItem } from '../../lib/imd/pricing';
import { hashToken, readShareResponse, TOKEN_RE } from '../../lib/imd/shareStore';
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

describe('client answer on a share link', () => {
  const boq = priceDesign([{ id: '1', room: 'Living', catalogItem: sofa, qty: 1 }], []);
  const levels = { chosen: 'better' as const, totals: [100, 200, 952914.9].map((grand_total) => ({ taxable: 0, gst: 0, grand_total })), rooms: [], items: [], same: 0, typed: 0 };
  const view = { allow_response: true, response: null, boq: { ...boq, levels } };
  const say = (more: object, v: Parameters<typeof readShareResponse>[0] = view) => readShareResponse(v, { response: 'approved', name: ' Asha ', note: '', ...more });

  it('approves the proposal as it is, with or without its own level', () => {
    expect(say({})).toEqual({ response: 'approved', name: 'Asha', note: '' });
    expect(say({ level: 'better' })).toEqual({ response: 'approved', name: 'Asha', note: '' });
  });
  it('records another level as a change request with its price', () => {
    expect(say({ response: 'changes_requested', level: 'best', note: 'Darker sofa' }).note).toBe('Please use the Best finishes (₹9,52,914.90 with GST).\nDarker sofa');
    expect(say({ response: 'changes_requested', level: 'good' }).response).toBe('changes_requested');
  });
  it('never approves a level the proposal does not use', () => {
    expect(() => say({ level: 'best' })).toThrow('does not use the Best');
    expect(() => say({ level: 'good' }, { ...view, boq: { ...boq, levels: { ...levels, chosen: null } } })).toThrow('does not use the Good');
  });
  it('refuses a level that was not offered, and the usual bad answers', () => {
    expect(() => say({ level: 'best', response: 'changes_requested' }, { ...view, boq })).toThrow('not part of this proposal');
    expect(() => say({ level: 'platinum' })).toThrow('not part of this proposal');
    expect(() => say({ response: 'changes_requested', level: 'better' })).toThrow('Describe the changes');
    expect(() => say({ name: ' ' })).toThrow('Enter your name');
    expect(() => say({}, { ...view, response: 'approved' })).toThrow('already been recorded');
    expect(() => say({}, { ...view, allow_response: false })).toThrow('view-only');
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
