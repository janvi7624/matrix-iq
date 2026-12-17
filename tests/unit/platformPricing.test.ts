import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PRICING_MODEL,
  addOnMonthly,
  listAddOns,
  validateAddOnCatalog,
  marginOnCost,
  mergePricingModel,
  orgMonthlyBill,
  parseOrgBillingInput,
  quotePrice,
  readOrgBilling,
  roundUp,
  validatePricingModel,
  type PricingModel
} from '../../lib/platform/pricingShared';
import { orgMonthlyRevenue } from '../../lib/platform/costs';

const MODEL: PricingModel = { marginPct: 100, platformCosts: [], expectedOrganizations: 1, orgCosts: [], orgBaseInr: 300, perEmployeeInr: 20, featurePerEmployeeInr: 2, featureCosts: { leads: 5 }, yearlyMonths: 10, roundTo: 100 };

describe('roundUp', () => {
  it('rounds up to the step, and to the paisa when the step is 0', () => {
    expect(roundUp(1520, 100)).toBe(1600);
    expect(roundUp(1600, 100)).toBe(1600);
    expect(roundUp(12.341, 0)).toBe(12.35);
    expect(roundUp(0, 100)).toBe(0);
    expect(roundUp(-5, 100)).toBe(0);
  });
});

describe('quotePrice', () => {
  it('max cost = base + employees × per employee + employees × each feature; price = cost × (1 + margin)', () => {
    const q = quotePrice(MODEL, { employees: 10, modules: ['leads', 'quotations'] });
    // 300 + 10×20 + 10×(5 + 2) = 570
    expect(q.maxCost).toBe(570);
    expect(q.employeeCost).toBe(200);
    expect(q.featureCost).toBe(70);
    expect(q.priceMonthly).toBe(1200); // 1140 rounded up to 100
    expect(q.priceYearly).toBe(12000);
    expect(q.extraEmployeePrice).toBe(54); // (20 + 5 + 2) × 2
    expect(q.features).toBe(2);
  });

  it('more employees or more features cost more', () => {
    const small = quotePrice(MODEL, { employees: 10, modules: ['tasks'] });
    expect(quotePrice(MODEL, { employees: 50, modules: ['tasks'] }).maxCost).toBeGreaterThan(small.maxCost);
    expect(quotePrice(MODEL, { employees: 10, modules: ['tasks', 'projects'] }).maxCost).toBeGreaterThan(small.maxCost);
  });

  it('ignores unknown and repeated features', () => {
    const q = quotePrice(MODEL, { employees: 1, modules: ['tasks', 'tasks', 'nope' as never] });
    expect(q.features).toBe(1);
  });
});

describe('add-on catalog', () => {
  it('lists every feature (cost + margin unless a price is set) and the custom add-ons', () => {
    const items = listAddOns(MODEL, {
      features: { tasks: { pricePerEmployee: 9 }, expenses: { active: false } },
      custom: [{ id: 'storage-50', name: 'Extra 50 GB', description: '', charge: 'flat', costInr: 120, priceInr: null, active: true }]
    });
    const leads = items.find((i) => i.key === 'leads')!;
    expect(leads).toMatchObject({ kind: 'feature', charge: 'perEmployee', unitCost: 5, unitPrice: 10, autoPrice: true, active: true });
    expect(items.find((i) => i.key === 'tasks')).toMatchObject({ unitCost: 2, unitPrice: 9, autoPrice: false });
    expect(items.find((i) => i.key === 'expenses')?.active).toBe(false);
    expect(items.find((i) => i.key === 'custom:storage-50')).toMatchObject({ kind: 'custom', charge: 'flat', unitCost: 120, unitPrice: 300 });
  });
  it('monthly: per employee × employees, flat once', () => {
    expect(addOnMonthly({ charge: 'perEmployee', unitCost: 5, unitPrice: 10 }, 15)).toEqual({ maxCost: 75, price: 150 });
    expect(addOnMonthly({ charge: 'flat', unitCost: 120, unitPrice: 240 }, 15)).toEqual({ maxCost: 120, price: 240 });
  });
  it('validates custom add-ons and makes their id from the name', () => {
    const ok = validateAddOnCatalog({ custom: [{ name: 'Priority support', charge: 'flat', costInr: '500', priceInr: '' }] });
    expect(ok.ok && ok.catalog.custom[0]).toMatchObject({ id: 'priority-support', costInr: 500, priceInr: null, active: true });
    expect(validateAddOnCatalog({ custom: [{ name: '', costInr: 1 }] }).ok).toBe(false);
    expect(validateAddOnCatalog({ custom: [{ name: 'A', costInr: -1 }] }).ok).toBe(false);
    expect(validateAddOnCatalog({ custom: [{ name: 'A', costInr: 1 }, { name: 'a', costInr: 1 }] }).ok).toBe(false);
  });
  it('bills a custom add-on like a feature add-on', () => {
    const b = orgMonthlyBill({ plan: GROWTH, addOns: [{ key: 'custom:storage-50', priceMonthly: 300 }], employees: 5 });
    expect(b.total).toBe(10300);
    expect(b.modules).toEqual(['leads', 'tasks']);
  });
});

describe('marginOnCost', () => {
  it('margin is % of the cost', () => {
    expect(marginOnCost(200, 100)).toBe(100);
    expect(marginOnCost(150, 100)).toBe(50);
    expect(marginOnCost(100, 0)).toBeNull();
  });
});

describe('validatePricingModel / mergePricingModel', () => {
  it('accepts numeric strings and per-feature costs, and skips empty ones', () => {
    const r = validatePricingModel({ ...MODEL, marginPct: '150', featureCosts: { leads: '4', tasks: '' } });
    expect(r.ok && r.model.marginPct).toBe(150);
    expect(r.ok && r.model.featureCosts).toEqual({ leads: 4 });
  });
  it('rejects out-of-range values', () => {
    const r = validatePricingModel({ ...MODEL, marginPct: -1, yearlyMonths: 13, featureCosts: { leads: -2 } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(['featureCosts.leads', 'marginPct', 'yearlyMonths']);
  });
  it('falls back to defaults', () => {
    expect(mergePricingModel(null)).toEqual(DEFAULT_PRICING_MODEL);
    expect(mergePricingModel({ marginPct: 80 }).marginPct).toBe(80);
  });
});

const GROWTH = { price_monthly: 10000, included_users: 20, extra_user_price: 300, modules: ['leads', 'tasks'] as never[] };

describe('orgMonthlyBill', () => {
  it('plan + extra employees + add-ons', () => {
    const b = orgMonthlyBill({ plan: GROWTH, addOns: [{ key: 'expenses', priceMonthly: 500 }], employees: 25 });
    expect(b.extraEmployees).toBe(5);
    expect(b.extraEmployeesTotal).toBe(1500);
    expect(b.addOnsTotal).toBe(500);
    expect(b.total).toBe(12000);
    expect(b.modules).toEqual(['leads', 'tasks', 'expenses']);
  });
  it('an add-on already in the plan is not charged', () => {
    expect(orgMonthlyBill({ plan: GROWTH, addOns: [{ key: 'leads', priceMonthly: 500 }], employees: 5 }).total).toBe(10000);
  });
  it('a custom plan replaces the plan', () => {
    const b = orgMonthlyBill({ plan: null, custom: { employees: 10, modules: ['tasks'], priceMonthly: 2000, extraEmployeePrice: 100 }, employees: 12 });
    expect(b.total).toBe(2200);
  });
  it('a quoted plan bills 0 and says so', () => {
    const b = orgMonthlyBill({ plan: { ...GROWTH, price_monthly: null }, employees: 5 });
    expect(b.quoted).toBe(true);
    expect(b.total).toBe(0);
  });
});

describe('readOrgBilling / parseOrgBillingInput', () => {
  it('reads only a custom plan when the plan is custom, and drops junk add-ons', () => {
    const r = readOrgBilling({ plan: 'growth', custom: { employees: 5 }, addOns: [{ key: 'expenses', priceMonthly: '300' }, { key: 'x' }, null] });
    expect(r.custom).toBeNull();
    expect(r.addOns).toEqual([{ key: 'expenses', priceMonthly: 300 }]);
  });
  it('validates a custom plan', () => {
    expect(() => parseOrgBillingInput({ custom: { employees: 0, modules: ['tasks'], priceMonthly: 1 } }, true, [])).toThrow(/employees/);
    expect(() => parseOrgBillingInput({ custom: { employees: 5, modules: [], priceMonthly: 1 } }, true, [])).toThrow(/feature/);
    const ok = parseOrgBillingInput({ custom: { employees: '5', modules: ['tasks'], priceMonthly: '999' }, addOns: [{ key: 'tasks', priceMonthly: 1 }, { key: 'leads', priceMonthly: 50 }] }, true, []);
    expect(ok.custom).toEqual({ employees: 5, modules: ['tasks'], priceMonthly: 999, extraEmployeePrice: 0 });
    // tasks is in the custom plan already, so only leads is an add-on.
    expect(ok.addOns).toEqual([{ key: 'leads', priceMonthly: 50 }]);
  });
});

describe('orgMonthlyRevenue', () => {
  const plans = new Map([['growth', GROWTH]]);
  it('bills active organizations their whole bill; trials pay 0', () => {
    const profile = { plan: 'growth', addOns: [{ key: 'expenses', priceMonthly: 500 }] };
    expect(orgMonthlyRevenue({ status: 'active', profile, employees: 21 }, plans)).toEqual({ revenue: 10800, quoted: false });
    expect(orgMonthlyRevenue({ status: 'trial', profile, employees: 21 }, plans)).toEqual({ revenue: 0, quoted: false });
  });
  it('bills a custom plan', () => {
    const profile = { plan: 'custom', custom: { employees: 10, modules: ['tasks'], priceMonthly: 3000, extraEmployeePrice: 0 } };
    expect(orgMonthlyRevenue({ status: 'active', profile, employees: 30 }, plans)).toEqual({ revenue: 3000, quoted: false });
  });
});

describe('cost sheet', () => {
  it('fixed cost per organization = platform costs ÷ organizations + its own costs', () => {
    const r = validatePricingModel({
      ...MODEL,
      platformCosts: [{ name: 'Server', monthlyInr: '1500' }, { name: 'Dev', monthlyInr: 20000 }, { name: '', monthlyInr: '' }],
      expectedOrganizations: '10',
      orgCosts: [{ name: 'Support', monthlyInr: 800 }]
    });
    expect(r.ok && r.model.orgBaseInr).toBe(2950);
    expect(r.ok && r.model.platformCosts).toHaveLength(2); // the empty row is dropped
  });
  it('a cost needs a name and a valid amount', () => {
    expect(validatePricingModel({ ...MODEL, platformCosts: [{ name: '', monthlyInr: 5 }] }).ok).toBe(false);
    expect(validatePricingModel({ ...MODEL, orgCosts: [{ name: 'X', monthlyInr: -1 }] }).ok).toBe(false);
  });
  it('the default sheet counts every bill', () => {
    // (1,500 + 300 + 100 + 20,000) ÷ 10 + 800
    expect(DEFAULT_PRICING_MODEL.orgBaseInr).toBe(2990);
  });
});

describe('built-in plan prices (lib/plans.ts)', () => {
  // List prices are set by hand (and edited in the Platform), so they are not
  // pinned to the cost model — but a built-in plan must never sell below cost.
  it('cover max cost at the default pricing model, with yearly = 10 months', async () => {
    const { PLANS } = await import('../../lib/plans');
    for (const p of PLANS.filter((x) => x.includedUsers !== null)) {
      const q = quotePrice(DEFAULT_PRICING_MODEL, { employees: p.includedUsers!, modules: p.modules });
      expect(p.monthlyPrice!).toBeGreaterThanOrEqual(q.maxCost);
      expect(p.yearlyPrice).toBe(p.monthlyPrice! * 10);
      expect(p.extraUserPrice).toBe(q.extraEmployeePrice);
    }
  });
});
