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

const MODEL: PricingModel = { marginPct: 100, perEmployeeInr: 20, featureMonthlyInr: 200, featureCosts: { leads: 500 }, storagePerGbInr: 2, storageGb: 10, yearlyMonths: 10, roundTo: 100 };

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
  it('cost = features + employees × cost per employee + GB × cost per GB; price = cost × (1 + margin)', () => {
    const q = quotePrice(MODEL, { employees: 10, modules: ['leads', 'quotations'] });
    // (500 + 200) + 10×20 + 10 GB×2 = 920
    expect(q.featureCost).toBe(700);
    expect(q.employeeCost).toBe(200);
    expect(q.storageCost).toBe(20);
    expect(q.maxCost).toBe(920);
    expect(q.priceMonthly).toBe(1900); // 1840 rounded up to 100
    expect(q.priceYearly).toBe(19000);
    expect(q.extraEmployeePrice).toBe(40); // 20 × 2
    expect(q.features).toBe(2);
  });

  it("uses the plan's own storage when given", () => {
    expect(quotePrice(MODEL, { employees: 0, modules: [], storageGb: 50 }).storageCost).toBe(100);
  });

  it('more employees or more features cost more; development is not a fixed cost', () => {
    const small = quotePrice(MODEL, { employees: 10, modules: ['tasks'] });
    expect(quotePrice(MODEL, { employees: 50, modules: ['tasks'] }).maxCost).toBeGreaterThan(small.maxCost);
    expect(quotePrice(MODEL, { employees: 10, modules: ['tasks', 'projects'] }).maxCost).toBeGreaterThan(small.maxCost);
    expect(quotePrice(MODEL, { employees: 0, modules: [], storageGb: 0 }).maxCost).toBe(0);
  });

  it('ignores unknown and repeated features', () => {
    const q = quotePrice(MODEL, { employees: 1, modules: ['tasks', 'tasks', 'nope' as never] });
    expect(q.features).toBe(1);
  });

  it('the smallest plan at the defaults: 3 features, 15 employees, 10 GB', () => {
    const q = quotePrice(DEFAULT_PRICING_MODEL, { employees: 15, modules: ['marketingRequests', 'festivalCampaigns', 'auditLog'], storageGb: 10 });
    // 3 × 100 + 15 × 10 + 10 × 2
    expect(q.maxCost).toBe(470);
    expect(q.priceMonthly).toBe(940);
  });
});
describe('add-on catalog', () => {
  it('lists every feature (list price × employee multiplier unless a price is set) and the custom add-ons', () => {
    const items = listAddOns(MODEL, {
      features: { tasks: { priceMonthly: 9 }, expenses: { active: false } },
      custom: [{ id: 'storage-50', name: 'Extra 50 GB', description: '', charge: 'flat', costInr: 120, priceInr: null, active: true }]
    });
    // In every plan and no list price: not sold on its own until a price is set.
    expect(items.find((i) => i.key === 'leads')).toMatchObject({ kind: 'feature', charge: 'tiered', unitCost: 500, unitPrice: 0, priced: false, active: false });
    expect(items.find((i) => i.key === 'tasks')).toMatchObject({ unitCost: 200, unitPrice: 9, autoPrice: false, active: true });
    expect(items.find((i) => i.key === 'metaLeads')).toMatchObject({ charge: 'tiered', unitPrice: 799, autoPrice: true, active: true });
    expect(items.find((i) => i.key === 'customModules')).toMatchObject({ unitPrice: 1499, priceFrom: true });
    expect(items.find((i) => i.key === 'expenses')?.active).toBe(false);
    expect(items.find((i) => i.key === 'custom:storage-50')).toMatchObject({ kind: 'custom', charge: 'flat', unitCost: 120, unitPrice: 300 });
  });
  it('monthly: per employee × employees, flat once; a feature costs the same whatever the size', () => {
    expect(addOnMonthly({ charge: 'perEmployee', unitCost: 5, unitPrice: 10 }, 15)).toEqual({ maxCost: 75, price: 150, multiplier: 1 });
    expect(addOnMonthly({ charge: 'flat', unitCost: 120, unitPrice: 240 }, 15)).toEqual({ maxCost: 120, price: 240, multiplier: 1 });
    expect(addOnMonthly({ kind: 'feature', charge: 'tiered', unitCost: 2, unitPrice: 799 }, 60)).toEqual({ maxCost: 2, price: 1198.5, multiplier: 1.5 });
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
    expect(mergePricingModel({ featureMonthlyInr: 100, marginPct: 80 }).marginPct).toBe(80);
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
    expect(() => parseOrgBillingInput({ custom: { employees: 0, modules: ['tasks'], priceMonthly: 1 } }, true, [])).toThrow(/users must be/);
    expect(() => parseOrgBillingInput({ custom: { employees: 5, modules: [], priceMonthly: 1 } }, true, [])).toThrow(/at least one module/);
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

describe('pricing model storage', () => {
  it('validates the numbers and keeps feature costs', () => {
    const r = validatePricingModel({ ...MODEL, featureMonthlyInr: '150', featureCosts: { tasks: '80', nope: 5 } });
    expect(r.ok && r.model.featureMonthlyInr).toBe(150);
    expect(r.ok && r.model.featureCosts).toEqual({ tasks: 80 });
    expect(validatePricingModel({ ...MODEL, storagePerGbInr: -1 }).ok).toBe(false);
  });
  it('a model saved before per-feature costs gives way to the defaults', () => {
    expect(mergePricingModel({ marginPct: 50, perEmployeeInr: 3, featurePerEmployeeInr: 0.5, orgBaseInr: 2990 })).toEqual(DEFAULT_PRICING_MODEL);
    expect(mergePricingModel({ ...DEFAULT_PRICING_MODEL, marginPct: 50 }).marginPct).toBe(50);
  });
});
describe('built-in plan prices (lib/plans.ts)', () => {
  // List prices are set by hand (and edited in the Platform), so they are not
  // pinned to the cost model — but a built-in plan must never sell below cost.
  it('cover max cost at the default pricing model, with yearly = 12 months less 10%', async () => {
    const { PLANS } = await import('../../lib/plans');
    for (const p of PLANS.filter((x) => x.includedUsers !== null)) {
      const q = quotePrice(DEFAULT_PRICING_MODEL, { employees: p.includedUsers!, modules: p.modules });
      expect(p.monthlyPrice!).toBeGreaterThanOrEqual(q.maxCost);
      expect(p.yearlyPrice).toBe(Math.round(p.monthlyPrice! * 12 * 0.9 * 100) / 100);
      expect(p.extraUserPrice!).toBeGreaterThanOrEqual(q.extraEmployeePrice);
    }
  });
});
