import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FEATURE_PRICES,
  DEFAULT_PRICING_RULES,
  calculateSubscription,
  cycleCharges,
  discountPaise,
  fromPaise,
  lockDiffers,
  lockPrices,
  mergePricingRules,
  parseDiscount,
  parseQuoteSelection,
  readPriceLock,
  tierMultiplier,
  validatePricingRules,
  type PriceAddOn,
  type PricePlan
} from '../../lib/platform/subscriptionPricing';
import { PLANS } from '../../lib/plans';
import { cycleInvoice, normalizeLine } from '../../lib/platform/invoiceRules';
import { listAddOns, orgMonthlyBill, parseOrgBillingInput, readOrgBilling, DEFAULT_PRICING_MODEL } from '../../lib/platform/pricingShared';
import { canMoveQuote, classifyPlanChange, effectiveGstRate, parseQuoteInput, renewedAddOns } from '../../lib/platform/subscriptionStore';

const rules = DEFAULT_PRICING_RULES;
const planOf = (id: string): PricePlan => {
  const p = PLANS.find((x) => x.id === id)!;
  return { id: p.id, name: p.name, priceMonthly: p.monthlyPrice, includedEmployees: p.includedUsers, extraEmployeePrice: p.extraUserPrice, modules: p.modules };
};
const feature = (key: keyof typeof DEFAULT_FEATURE_PRICES): PriceAddOn => ({ key, name: key, basePrice: DEFAULT_FEATURE_PRICES[key]!, scaling: 'tiered' });
const price = (over: Partial<Parameters<typeof calculateSubscription>[0]>) =>
  calculateSubscription({ plan: planOf('starter'), employees: 1, cycle: 'monthly', rules, gstRate: 18, ...over });

describe('the four plans', () => {
  it('has the list prices, employees and features', () => {
    const rows = PLANS.map((p) => [p.id, p.monthlyPrice, p.includedUsers, p.extraUserPrice, p.modules.length]);
    expect(rows).toEqual([
      ['starter', 5999, 15, 150, 6],
      ['growth', 9999, 50, 100, 13],
      ['business', 17999, 150, 60, 19],
      ['enterprise', null, null, null, 19]
    ]);
  });
  it('sells the 13 features not in Starter at their list prices', () => {
    expect(DEFAULT_FEATURE_PRICES).toEqual({
      metaLeads: 799, partnerPortal: 999, tms: 999, fieldOps: 699, support: 799, performanceReview: 699, expenses: 599,
      accounts: 1499, marketingRequests: 499, festivalCampaigns: 499, analytics: 999, customModules: 1499, auditLog: 499
    });
  });
});

describe('the brief’s worked examples', () => {
  it('Starter: ₹5,999 + (20 − 15) × ₹150 = ₹6,749', () => {
    const p = price({ plan: planOf('starter'), employees: 20 });
    expect(fromPaise(p.monthlySubtotalPaise)).toBe(6749);
    expect(p.extraEmployees).toBe(5);
  });
  it('Growth: ₹9,999 + 10 × ₹100 + (₹799 + ₹999 + ₹499) × 1.5 = ₹14,444.50', () => {
    const p = price({ plan: planOf('growth'), employees: 60, addOns: [feature('metaLeads'), feature('partnerPortal'), feature('festivalCampaigns')] });
    expect(p.multiplier).toBe(1.5);
    expect(fromPaise(p.addOnsBasePaise)).toBe(2297);
    expect(fromPaise(p.addOnScalingPaise)).toBe(1148.5);
    expect(fromPaise(p.monthlySubtotalPaise)).toBe(14444.5);
  });
  it('Business: ₹17,999 + 25 × ₹60 + ₹999 × 3 = ₹22,496', () => {
    const support: PriceAddOn = { key: 'custom:priority-support', name: 'Priority support', basePrice: 999, scaling: 'tiered', moduleKey: null };
    const p = price({ plan: planOf('business'), employees: 175, addOns: [support] });
    expect(p.multiplier).toBe(3);
    expect(fromPaise(p.monthlySubtotalPaise)).toBe(22496);
  });
  it('Annual Growth: ₹9,999 × 12 − 10% = ₹1,07,989.20 before GST', () => {
    const p = price({ plan: planOf('growth'), employees: 50, cycle: 'yearly' });
    expect(fromPaise(p.annualSubtotalPaise)).toBe(119988);
    expect(fromPaise(p.annualDiscountPaise)).toBe(11998.8);
    expect(fromPaise(p.annualTaxablePaise)).toBe(107989.2);
    expect(fromPaise(p.due.recurringPaise)).toBe(107989.2);
  });
});

describe('employee multipliers', () => {
  it('follows the tiers, and asks for a quotation above 300', () => {
    expect([1, 50, 51, 100, 101, 150, 151, 300].map((n) => tierMultiplier(rules.tiers, n).multiplier)).toEqual([1, 1, 1.5, 1.5, 2, 2, 3, 3]);
    expect(tierMultiplier(rules.tiers, 301)).toEqual({ multiplier: null, label: 'Above 300 employees' });
  });
  it('flags a quote above 300 with tiered add-ons, and uses the agreed multiplier', () => {
    const open = price({ plan: planOf('growth'), employees: 320, addOns: [feature('metaLeads')] });
    expect(open.requiresQuote).toBe(true);
    const agreed = price({ plan: planOf('growth'), employees: 320, addOns: [feature('metaLeads')], negotiated: { multiplier: 4 } });
    expect(agreed.requiresQuote).toBe(false);
    expect(fromPaise(agreed.addOnsPaise)).toBe(3196);
  });
  it('does not need a quote above 300 when nothing scales', () => {
    expect(price({ plan: planOf('business'), employees: 400 }).requiresQuote).toBe(false);
  });
});

describe('add-ons', () => {
  it('never charges a feature the plan already includes', () => {
    const p = price({ plan: planOf('growth'), employees: 10, addOns: [feature('expenses'), feature('auditLog')] });
    expect(p.lines.filter((l) => l.kind === 'addon').map((l) => l.key)).toEqual(['auditLog']);
    expect(p.skipped).toEqual([{ key: 'expenses', reason: 'Already included in Growth.' }]);
  });
  it('charges an add-on sent twice only once', () => {
    const p = price({ plan: planOf('starter'), employees: 10, addOns: [feature('auditLog'), feature('auditLog')] });
    expect(fromPaise(p.addOnsPaise)).toBe(499);
    expect(p.skipped[0].reason).toMatch(/once/);
  });
  it('charges nothing extra on Business: every feature is included', () => {
    const all = Object.keys(DEFAULT_FEATURE_PRICES).map((k) => feature(k as keyof typeof DEFAULT_FEATURE_PRICES));
    expect(price({ plan: planOf('business'), employees: 100, addOns: all }).addOnsPaise).toBe(0);
  });
  it('flat and per-employee add-ons', () => {
    const p = price({ employees: 10, addOns: [{ key: 'custom:a', name: 'A', basePrice: 300, scaling: 'flat', moduleKey: null }, { key: 'custom:b', name: 'B', basePrice: 5, scaling: 'perEmployee', moduleKey: null }] });
    expect(fromPaise(p.addOnsPaise)).toBe(350);
  });
  it('flags a starting price for confirmation', () => {
    const p = price({ addOns: [{ ...feature('customModules'), priceFrom: true }] });
    expect(p.requiresQuote).toBe(true);
  });
});

describe('discounts and GST', () => {
  it('takes the discount off before GST, and charges GST once', () => {
    const p = price({ plan: planOf('starter'), employees: 15, discount: { type: 'percent', value: 10 } });
    expect(fromPaise(p.monthlyDiscountPaise)).toBe(599.9);
    expect(fromPaise(p.monthlySubtotalPaise)).toBe(5399.1);
    expect(fromPaise(p.monthlyGstPaise)).toBe(971.84);
    expect(fromPaise(p.monthlyPayablePaise)).toBe(6370.94);
    expect(p.due.totalPaise).toBe(p.monthlyPayablePaise);
  });
  it('yearly: negotiated discount, then the annual discount, then GST', () => {
    const p = price({ plan: planOf('growth'), employees: 50, cycle: 'yearly', discount: { type: 'amount', value: 999 } });
    expect(fromPaise(p.monthlySubtotalPaise)).toBe(9000);
    expect(fromPaise(p.annualTaxablePaise)).toBe(97200);
    expect(fromPaise(p.annualGstPaise)).toBe(17496);
    expect(fromPaise(p.due.discountPaise)).toBe(999 * 12 + 10800);
  });
  it('caps a discount at the amount', () => {
    expect(discountPaise(1000, { type: 'amount', value: 50 })).toBe(1000);
    expect(discountPaise(1000, { type: 'percent', value: 150 })).toBe(1000);
  });
  it('one-time charges are taxed with the first bill but never part of the monthly subtotal', () => {
    const p = price({ plan: planOf('starter'), employees: 15, oneTime: [{ key: 's', description: 'Setup', amount: 10000 }] });
    expect(fromPaise(p.monthlySubtotalPaise)).toBe(5999);
    expect(fromPaise(p.due.taxablePaise)).toBe(15999);
    expect(fromPaise(p.due.gstPaise)).toBe(2879.82);
  });
  it('GST is charged only when the seller is registered', () => {
    expect(effectiveGstRate({ sellerGstin: '', defaultRate: 18 })).toBe(0);
    expect(effectiveGstRate({ sellerGstin: '27AAAAA0000A1Z5', defaultRate: 18 })).toBe(18);
  });
});

describe('enterprise', () => {
  it('needs an agreed plan price, then prices like any plan', () => {
    expect(price({ plan: planOf('enterprise'), employees: 500 }).requiresQuote).toBe(true);
    const p = price({
      plan: planOf('enterprise'),
      employees: 500,
      negotiated: { planPrice: 45000, includedEmployees: 400, extraEmployeePrice: 40 },
      services: [{ key: 'dedicated', description: 'Dedicated support', amount: 5000 }],
      oneTime: [{ key: 'setup', description: 'Setup', amount: 25000 }, { key: 'int', description: 'Integration', amount: 15000 }],
      discount: { type: 'percent', value: 5 }
    });
    expect(p.requiresQuote).toBe(false);
    expect(fromPaise(p.monthlyGrossPaise)).toBe(45000 + 100 * 40 + 5000);
    expect(fromPaise(p.monthlySubtotalPaise)).toBe(51300);
    expect(fromPaise(p.oneTimePaise)).toBe(40000);
  });
  it('parses the quotation builder and refuses bad input', () => {
    const q = parseQuoteInput({ customerName: 'Acme', planId: 'enterprise', employees: '500', negotiated: { planPrice: '45000', multiplier: '' }, oneTime: [{ description: 'Setup', amount: '25000' }, {}] });
    expect(q.negotiated.planPrice).toBe(45000);
    expect(q.oneTime).toEqual([{ key: 'oneTime-1', description: 'Setup', amount: 25000 }]);
    expect(() => parseQuoteInput({ planId: 'growth', employees: 5 })).toThrow(/Customer/);
    expect(() => parseQuoteInput({ customerName: 'A', planId: 'growth', employees: 0 })).toThrow(/Employees/);
    expect(() => parseQuoteInput({ customerName: 'A', planId: 'growth', employees: 5, discount: { type: 'percent', value: 120 } })).toThrow(/100%/);
  });
  it('quotation statuses', () => {
    expect(canMoveQuote('draft', 'sent')).toBe(true);
    expect(canMoveQuote('sent', 'accepted')).toBe(true);
    expect(canMoveQuote('accepted', 'draft')).toBe(false);
    expect(canMoveQuote('draft', 'accepted')).toBe(false);
  });
});

describe('selections from a browser', () => {
  it('keeps keys only — prices sent along are ignored', () => {
    const s = parseQuoteSelection({ planId: 'growth', employees: 60, cycle: 'yearly', addOns: ['metaLeads', 'metaLeads', 5], price: 1 });
    expect(s).toEqual({ planId: 'growth', employees: 60, cycle: 'yearly', addOnKeys: ['metaLeads'] });
    expect(parseQuoteSelection({ planId: 'growth', employees: 0 })).toEqual({ error: expect.any(String) });
  });
});

describe('billing rules', () => {
  it('validates tiers and discount', () => {
    expect(validatePricingRules({ tiers: [{ upTo: 10, multiplier: 1 }, { upTo: 5, multiplier: 2 }], annualDiscountPct: 10 }).ok).toBe(false);
    expect(validatePricingRules({ tiers: [{ upTo: 10, multiplier: 1 }], annualDiscountPct: 95 }).ok).toBe(false);
    expect(validatePricingRules({ tiers: [{ upTo: '10', multiplier: '1.25' }], annualDiscountPct: '15' })).toEqual({ ok: true, rules: { tiers: [{ upTo: 10, multiplier: 1.25 }], annualDiscountPct: 15 } });
    expect(mergePricingRules({ tiers: 'bad' })).toEqual(DEFAULT_PRICING_RULES);
  });
});

describe('price locks — existing customers are not repriced', () => {
  const growth = { id: 'growth', price_monthly: 12999, included_users: 50, extra_user_price: 150, modules: planOf('growth').modules as never[] };
  const lock = lockPrices({ id: 'growth', priceMonthly: 9999, includedEmployees: 50, extraEmployeePrice: 19 }, rules, 'a@b.c', new Date('2026-01-01'));

  it('bills the locked prices, not a later list price', () => {
    const b = orgMonthlyBill({ plan: growth, employees: 55, lock });
    expect(b.locked).toBe(true);
    expect(b.total).toBe(9999 + 5 * 19);
    expect(orgMonthlyBill({ plan: growth, employees: 55 }).total).toBe(12999 + 5 * 150);
  });
  it('ignores a lock for another plan', () => {
    expect(orgMonthlyBill({ plan: { ...growth, id: 'business' }, employees: 10, lock }).locked).toBe(false);
  });
  it('keeps a legacy add-on flat, scales a tiered one', () => {
    const b = orgMonthlyBill({ plan: growth, employees: 80, lock, addOns: [{ key: 'metaLeads', priceMonthly: 799, scaling: 'tiered' }, { key: 'auditLog', priceMonthly: 400 }] });
    expect(b.addOns.map((a) => a.amount)).toEqual([1198.5, 400]);
  });
  it('reads the profile and round-trips the lock', () => {
    const r = readOrgBilling({ plan: 'growth', priceLock: lock, billingCycle: 'yearly', billingDiscount: { type: 'amount', value: 500 }, addOns: [{ key: 'metaLeads', priceMonthly: 799, scaling: 'tiered' }] });
    expect(r.lock).toEqual(lock);
    expect(r.cycle).toBe('yearly');
    expect(r.discount).toEqual({ type: 'amount', value: 500 });
    expect(r.addOns[0].scaling).toBe('tiered');
    expect(readOrgBilling({ plan: 'business', priceLock: lock }).lock).toBeNull();
    expect(readPriceLock({})).toBeNull();
  });
  it('knows when renewal would change something', () => {
    expect(lockDiffers(lock, { priceMonthly: 9999, includedEmployees: 50, extraEmployeePrice: 19 }, rules)).toBe(false);
    expect(lockDiffers(lock, { priceMonthly: 9999, includedEmployees: 50, extraEmployeePrice: 100 }, rules)).toBe(true);
  });
  it('a kept add-on keeps the scaling it was sold with; a new one gets the catalog’s', () => {
    const names = new Map([['metaLeads', 'Meta'], ['auditLog', 'Audit']]);
    const scaling = new Map([['metaLeads', 'tiered' as const], ['auditLog', 'tiered' as const]]);
    const r = parseOrgBillingInput({ addOns: [{ key: 'metaLeads', priceMonthly: 799 }, { key: 'auditLog', priceMonthly: 400 }] }, false, [], names, { scaling, held: [{ key: 'auditLog', priceMonthly: 400 }] });
    expect(r.addOns).toEqual([{ key: 'metaLeads', priceMonthly: 799, scaling: 'tiered' }, { key: 'auditLog', priceMonthly: 400 }]);
  });
  it('renewal moves add-ons to today’s catalog price and scaling', () => {
    const catalog = listAddOns(DEFAULT_PRICING_MODEL, { features: {}, custom: [] });
    expect(renewedAddOns([{ key: 'auditLog', priceMonthly: 400 }, { key: 'module:gone', priceMonthly: 900 }], catalog)).toEqual([
      { key: 'auditLog', priceMonthly: 499, scaling: 'tiered' },
      { key: 'module:gone', priceMonthly: 900 }
    ]);
  });
  it('classifies plan changes', () => {
    const s = { id: 'starter', price_monthly: 5999, included_users: 15 };
    const g = { id: 'growth', price_monthly: 9999, included_users: 50 };
    expect(classifyPlanChange(null, g)).toBe('new');
    expect(classifyPlanChange(s, g)).toBe('upgrade');
    expect(classifyPlanChange(g, s)).toBe('downgrade');
    expect(classifyPlanChange(g, { id: 'enterprise', price_monthly: null, included_users: null })).toBe('upgrade');
  });
});

describe('yearly invoices agree with the quote', () => {
  it('× 12 months, negotiated discount × 12, plus the annual discount', () => {
    const lines = [
      normalizeLine({ kind: 'plan', description: 'Growth plan', quantity: 1, unitPrice: 9999, recurring: true, sourceRef: 'plan' }),
      normalizeLine({ kind: 'extra_employees', description: 'Extra', quantity: 10, unitPrice: 100, recurring: true, sourceRef: 'x' })
    ];
    const y = cycleInvoice(lines, 0, 'yearly', 10);
    expect(y.months).toBe(12);
    expect(y.lines.map((l) => [l.quantity, l.amount])).toEqual([[12, 119988], [120, 12000]]);
    expect(y.discount).toBe(13198.8);
    const quote = calculateSubscription({ plan: planOf('growth'), employees: 60, cycle: 'yearly', rules, gstRate: 0 });
    expect(y.lines.reduce((n, l) => n + l.amount, 0) - y.discount).toBe(fromPaise(quote.annualTaxablePaise));
    expect(cycleInvoice(lines, 500, 'monthly', 10)).toMatchObject({ discount: 500, months: 1 });
  });
  it('cycleCharges', () => {
    expect(cycleCharges(999900, 'yearly', 10)).toEqual({ months: 12, subtotalPaise: 11998800, annualDiscountPaise: 1199880, taxablePaise: 10798920 });
  });
});

describe('discount parsing', () => {
  it('reads and refuses', () => {
    expect(parseDiscount({ type: 'percent', value: '5' })).toEqual({ type: 'percent', value: 5 });
    expect(parseDiscount({ type: 'amount', value: '' })).toBeNull();
    expect(() => parseDiscount({ type: 'percent', value: 101 })).toThrow();
  });
});

describe('yearly list price', () => {
  it('is 12 months less the annual discount', async () => {
    const { yearlyListPrice } = await import('../../lib/platform/subscriptionPricing');
    expect(yearlyListPrice(9999, 10)).toBe(107989.2);
    expect(yearlyListPrice(5999, 10)).toBe(64789.2);
    expect(yearlyListPrice(null, 10)).toBeNull();
  });
});
