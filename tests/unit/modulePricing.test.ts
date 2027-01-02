import { describe, expect, it } from 'vitest';
import type { ScreenSection } from '../../lib/platform/screenPlan';
import {
  ADMIN_DEPARTMENT,
  adminOffer,
  amcText,
  billRows,
  buildModuleCatalog,
  DEFAULT_MODULE_PRICING,
  ModulePricingError,
  parseModulePricingSettings,
  parseModuleSelection,
  payableText,
  pickModules,
  priceModules,
  pricingLines,
  publicCatalog,
  startingModulePrices,
  type ModulePriceRow,
  type ModulePricingSettings,
  type ModuleSelection
} from '../../lib/platform/modulePricing';
import { isModuleQuote, parseModuleQuote, priceModuleQuote, quoteOf } from '../../lib/platform/moduleQuote';
import { commercialPrices } from '../../lib/platform/moduleSeedPrices';
import { agreedInstallation, installedOn, readInstallation } from '../../lib/platform/installationCharge';
import { summarizeBill } from '../../lib/platform/quoteRequestStore';
import { subscriptionProfile } from '../../lib/platform/moduleSubscription';
import { CUSTOM_PLAN_ID, orgMonthlyBill, readOrgBilling } from '../../lib/platform/pricingShared';
import { DEFAULT_PRICING_RULES } from '../../lib/platform/subscriptionPricing';

const item = (key: string, moduleKey: string | null, requires: string[] = []) => ({ key, label: key.toUpperCase(), moduleKey, requires, tabs: [] });
const SECTIONS: ScreenSection[] = [
  { label: ADMIN_DEPARTMENT, items: [item('users', null), item('audit', 'auditLog'), item('lead-rules', 'metaLeads', ['leads'])] },
  { label: 'Sales', items: [item('leads', 'leads'), item('quotes', 'quotations', ['projects']), item('projects', 'projects')] },
  { label: 'HR', items: [item('leave', 'attendance'), item('unpriced', 'interior'), item('needs-unpriced', 'support', ['unpriced'])] }
];
const prices = (over: Record<string, Partial<ModulePriceRow>> = {}) =>
  new Map<string, ModulePriceRow>(
    Object.entries({ audit: 200, 'lead-rules': 300, leads: 500, quotes: 2000, projects: 1000, leave: 0, 'needs-unpriced': 100 }).map(([k, price]) => [k, { price, status: 'active', ...over[k] }])
  );
const make = (settings: Partial<ModulePricingSettings> = {}, over: Record<string, Partial<ModulePriceRow>> = {}) =>
  buildModuleCatalog(SECTIONS, prices(over), { settings: { ...DEFAULT_MODULE_PRICING, installationCloud: 0, installationOnPrem: 0, ...settings }, yearlyDiscountPct: 10, gstRate: 18 });
/** With the installation charge, as it is sold. */
const sold = () => make({ installationCloud: DEFAULT_MODULE_PRICING.installationCloud, installationOnPrem: DEFAULT_MODULE_PRICING.installationOnPrem });
const sel = (over: Partial<ModuleSelection> = {}): ModuleSelection => ({ modules: ['leads'], users: 10, storageGb: 50, cycle: 'monthly', hosting: 'cloud', ...over });

describe('priceModules', () => {
  it('adds modules, users and storage, then GST (the examples of the spec)', () => {
    const bill = priceModules(make(), sel());
    expect(bill.users.total).toBe(1000); // 10 × ₹100
    expect(bill.storage.total).toBe(500); // 50 × ₹10
    expect(bill.monthlySubtotal).toBe(2000);
    expect(bill.gst).toBe(360);
    expect(bill.total).toBe(2360);
    expect(bill.yearlyDiscount).toBe(0);
  });

  it('takes the yearly discount off 12 months and charges GST on what is left', () => {
    const bill = priceModules(make(), sel({ cycle: 'yearly' }));
    expect([bill.periodSubtotal, bill.yearlyDiscount, bill.taxable, bill.gst, bill.total]).toEqual([24000, 2400, 21600, 3888, 25488]);
    expect(bill.monthlyEquivalent).toBe(1800);
  });

  it('charges one Administration fee below the threshold, however many are picked', () => {
    const one = priceModules(make(), sel({ modules: ['leads', 'audit'] }));
    const two = priceModules(make(), sel({ modules: ['leads', 'audit', 'lead-rules'] }));
    expect([one.admin.mode, one.admin.total, one.monthlySubtotal]).toEqual(['fee', 1000, 3000]);
    expect(two.monthlySubtotal).toBe(3000);
    expect(one.admin.toFree).toBe(5000);
  });

  it('charges no fee when no Administration module is picked', () => {
    expect(priceModules(make(), sel()).admin).toMatchObject({ mode: 'none', total: 0 });
  });

  it('makes Administration free exactly at the threshold, not a paisa before', () => {
    const at = (userPrice: number) => priceModules(make({ userPrice }), sel({ modules: ['leads', 'audit'], users: 1, storageGb: 0 }));
    expect(at(6500).admin).toMatchObject({ mode: 'free', total: 0, qualifying: 7000, toFree: 0 });
    expect(at(6499.99).admin).toMatchObject({ mode: 'fee', total: 1000, toFree: 0.01 });
  });

  it('the fee itself never helps to reach the threshold, and yearly billing uses the same monthly test', () => {
    const c = make({ adminThreshold: 2500, adminFee: 1000 });
    expect(priceModules(c, sel({ modules: ['leads', 'audit'] })).admin.mode).toBe('fee');
    expect(priceModules(c, sel({ modules: ['leads', 'audit'], cycle: 'yearly' })).admin.mode).toBe('fee');
  });

  it('charges each Administration module its own price when the rule is off', () => {
    const bill = priceModules(make({ adminRuleEnabled: false }), sel({ modules: ['leads', 'audit', 'lead-rules'] }));
    expect([bill.admin.mode, bill.admin.total, bill.monthlySubtotal]).toEqual(['priced', 500, 2500]);
  });

  it('charges only storage above the included GB, and nothing for users when user pricing is off', () => {
    const bill = priceModules(make({ includedStorageGb: 20, userPricingEnabled: false }), sel());
    expect([bill.storage.chargedGb, bill.storage.total, bill.users.total]).toEqual([30, 300, 0]);
    expect(priceModules(make({ includedStorageGb: 20, storageEnabled: false }), sel()).storage).toMatchObject({ gb: 20, total: 0 });
  });

  it('works in paise, so amounts never drift', () => {
    const bill = priceModules(make({ userPrice: 0.1, storagePrice: 0.1 }), sel({ modules: ['leave'], users: 3, storageGb: 0, cycle: 'yearly' }));
    expect([bill.monthlySubtotal, bill.periodSubtotal, bill.yearlyDiscount, bill.gst, bill.total]).toEqual([0.3, 3.6, 0.36, 0.58, 3.82]);
  });

  it('counts a repeated module once and never charges an always-on one', () => {
    expect(priceModules(make(), sel({ modules: ['leads', 'leads', 'users'] })).moduleTotal).toBe(500);
  });

  it('takes an agreed discount off before the yearly discount and GST', () => {
    const bill = priceModules(make(), sel({ cycle: 'yearly' }), { type: 'percent', value: 50 });
    expect([bill.monthlyGross, bill.specialDiscount, bill.monthlySubtotal, bill.taxable]).toEqual([2000, 1000, 1000, 10800]);
  });

  it('lists the bill in the order it is worked out', () => {
    expect(billRows(priceModules(make(), sel())).at(-1)).toEqual(['Payable per month', '₹2,360']);
  });
});

describe('installation and AMC', () => {
  it('charges ₹25,000 once on the MatrixIQ cloud, with GST, and leaves every later month as it was', () => {
    const bill = priceModules(sold(), sel());
    expect(bill.total).toBe(2360);
    expect(bill.installation).toEqual({ amount: 25000, installed: false, firstGst: 4860, firstTotal: 31860 }); // (2000 + 25000) + 18%
    expect(bill.amc).toBeNull();
    expect(payableText(bill)).toBe('₹2,360 per month including GST, plus ₹29,500 once for installation');
  });

  it('charges ₹75,000 instead with the customer’s own database and storage, and nothing for storage', () => {
    const bill = priceModules(sold(), sel({ hosting: 'onprem' }));
    expect(bill.storage).toMatchObject({ gb: 0, chargedGb: 0, total: 0 });
    expect(bill.monthlySubtotal).toBe(1500);
    expect(bill.installation).toMatchObject({ amount: 75000, firstTotal: 90270 }); // (1500 + 75000) + 18%
  });

  it('states an AMC of 20% of that installation, after year 2, without adding it to any total', () => {
    const bill = priceModules(sold(), sel({ hosting: 'onprem' }));
    expect(bill.amc).toEqual({ pct: 20, afterYears: 2, amount: 15000 });
    expect(amcText(bill.amc!)).toBe('20% of the installation charge a year (₹15,000 + GST), after year 2');
    expect(priceModules(make({ installationOnPrem: 75000, amcPct: 0 }), sel({ hosting: 'onprem' }))).toMatchObject({ amc: null, installation: { firstTotal: bill.installation!.firstTotal } });
  });

  it('gives no yearly or special discount on it', () => {
    const bill = priceModules(sold(), sel({ cycle: 'yearly' }), { type: 'percent', value: 50 });
    expect([bill.taxable, bill.installation!.amount, bill.installation!.firstTotal]).toEqual([10800, 25000, 42244]);
  });

  it('is not charged again where the organization is already installed, but is when it moves to its own database', () => {
    expect(priceModules(sold(), sel(), null, ['cloud']).installation).toMatchObject({ amount: 0, installed: true, firstTotal: 2360 });
    expect(priceModules(sold(), sel({ hosting: 'onprem' }), null, ['cloud']).installation).toMatchObject({ amount: 75000, installed: false });
  });

  it('takes the choice from the request, never an amount; no choice is the cloud', () => {
    const { hosting: _none, ...old } = sel();
    expect(parseModuleSelection(sold(), old).hosting).toBe('cloud');
    expect(parseModuleSelection(sold(), { ...sel({ hosting: 'onprem' }), storageGb: 'x', installation: 1 })).toEqual(sel({ hosting: 'onprem', storageGb: 0 }));
    expect(() => parseModuleSelection(sold(), { ...sel(), hosting: 'moon' })).toThrow(ModulePricingError);
  });

  it('is in the emails, the quotation and the public price list', () => {
    const rows = Object.fromEntries(summarizeBill(priceModules(sold(), sel({ hosting: 'onprem' }))).rows);
    expect(rows).toMatchObject({
      'Database and storage': 'Own database and storage (on-premise)',
      'Payable per month': '₹1,770',
      'Installation (one time, before GST)': '₹75,000',
      'Payable for the first month, with installation and GST': '₹90,270',
      'Annual maintenance (AMC)': expect.stringContaining('after year 2')
    });
    const quote = quoteOf(priceModules(sold(), sel()), [], [{ key: 'a', description: 'Integration', amount: 1000 }]);
    expect([quote.taxable, quote.total, quote.renewal]).toEqual([28000, 33040, 2360]);
    expect(pricingLines(sold())).toMatch(/Installation: ₹25,000 once on the MatrixIQ cloud; ₹75,000 once with your own database/);
  });

  it('keeps settings saved before there was an installation charge, with the standard amounts', () => {
    const { installationCloud: _a, installationOnPrem: _b, amcPct: _c, amcAfterYears: _d, ...saved } = { ...DEFAULT_MODULE_PRICING, userPrice: 150 };
    expect(parseModulePricingSettings(saved)).toEqual({ ...DEFAULT_MODULE_PRICING, userPrice: 150 });
    for (const bad of [{ installationCloud: -1 }, { installationOnPrem: '' }, { amcPct: 101 }, { amcAfterYears: 1.5 }]) expect(() => parseModulePricingSettings(bad)).toThrow(ModulePricingError);
  });
});

describe('what an organization already has installed', () => {
  const agreed = (over = {}) => readInstallation({ hosting: 'cloud', amount: 25000, done: [], ...over });

  it('an organization from before the charge owes nothing for where it runs', () => {
    expect(installedOn({ agreed: null, charged: [], ownDatabase: false })).toEqual(['cloud']);
    expect(installedOn({ agreed: null, charged: [], ownDatabase: true })).toEqual(['cloud', 'onprem']);
  });
  it('is installed once an invoice carries it, or when nothing was asked for it', () => {
    expect(installedOn({ agreed: agreed(), charged: [], ownDatabase: false })).toEqual([]);
    expect(installedOn({ agreed: agreed(), charged: ['cloud'], ownDatabase: false })).toEqual(['cloud']);
    expect(installedOn({ agreed: agreed({ amount: 0 }), charged: [], ownDatabase: false })).toEqual(['cloud']);
  });
  it('a new organization owes it; changing modules later neither drops nor repeats it', () => {
    const first = agreedInstallation(priceModules(sold(), sel()), [], null);
    expect(first).toEqual({ hosting: 'cloud', amount: 25000, done: [] });
    // Changed before the first invoice: still owed.
    expect(agreedInstallation(priceModules(sold(), sel({ users: 20 }), null, []), [], first)).toEqual(first);
    // Changed after it: kept, and the invoice line is what stops a second charge.
    expect(agreedInstallation(priceModules(sold(), sel({ users: 20 }), null, ['cloud']), ['cloud'], first)).toEqual(first);
  });
  it('moving to an own database owes the on-premise amount, and remembers the cloud was done', () => {
    expect(agreedInstallation(priceModules(sold(), sel({ hosting: 'onprem' }), null, ['cloud']), ['cloud'], null)).toEqual({ hosting: 'onprem', amount: 75000, done: ['cloud'] });
  });
  it('a request priced before there was a charge changes nothing', () => {
    const { hosting: _h, installation: _i, ...old } = priceModules(sold(), sel());
    expect(agreedInstallation(old, ['cloud'], null)).toBeNull();
  });
  it('reads a broken record as nothing', () => {
    for (const raw of [null, 'x', {}, { hosting: 'moon', amount: 5 }]) expect(readInstallation(raw)).toBeNull();
    expect(readInstallation({ hosting: 'cloud', amount: 'x', done: ['moon', 'onprem'] })).toEqual({ hosting: 'cloud', amount: 0, done: ['onprem'] });
  });
});

describe('parseModuleSelection (what the server accepts)', () => {
  const c = make({ minUsers: 5 }, { leave: { status: 'inactive' } });
  const refuse = (over: Record<string, unknown>) => () => parseModuleSelection(c, { ...sel(), ...over });

  it('drops repeats, always-on modules and every amount a browser sends', () => {
    expect(parseModuleSelection(c, { ...sel({ modules: ['leads', 'leads', 'users'] }), total: 1, userPrice: 0 })).toEqual(sel());
  });
  it('refuses unknown, inactive, unpriced and incomplete choices', () => {
    expect(refuse({ modules: ['nope'] })).toThrow(ModulePricingError);
    expect(refuse({ modules: ['leave'] })).toThrow(/LEAVE can’t be selected/);
    expect(refuse({ modules: ['unpriced'] })).toThrow(/Price on request/);
    expect(refuse({ modules: ['needs-unpriced'] })).toThrow(/Needs UNPRICED/);
    expect(refuse({ modules: ['quotes'] })).toThrow(/QUOTES needs PROJECTS/);
    expect(refuse({ modules: [] })).toThrow(/at least one/);
  });
  it('refuses wrong users, storage and cycle', () => {
    for (const users of [4, 5.5, -1, 'x', '', null, 1e9]) expect(refuse({ users })).toThrow(/Users/);
    for (const storageGb of [-1, 1.5, '', null]) expect(refuse({ storageGb })).toThrow(/Storage/);
    expect(refuse({ cycle: 'weekly' })).toThrow(/monthly or yearly/);
  });
});

describe('the catalog', () => {
  it('shows what customers can pick, hiding inactive modules', () => {
    const shown = publicCatalog(make({}, { leave: { status: 'inactive' } })).modules;
    expect(shown.some((m) => m.key === 'leave')).toBe(false);
    expect(shown.find((m) => m.key === 'users')).toMatchObject({ included: true, price: 0, blocked: null });
    expect(shown.every((m) => m.updatedBy === '')).toBe(true);
  });
  it('an Administration module needs no price while the rule is on', () => {
    const noPrice = new Map([...prices()].filter(([k]) => k !== 'audit'));
    const build = (adminRuleEnabled: boolean) => buildModuleCatalog(SECTIONS, noPrice, { settings: { ...DEFAULT_MODULE_PRICING, adminRuleEnabled }, yearlyDiscountPct: 10, gstRate: 18 }).modules.find((m) => m.key === 'audit')!;
    expect(build(true).blocked).toBeNull();
    expect(build(false).blocked).toBe('Price on request');
  });
  it('states the offer from the live count and threshold', () => {
    expect(adminOffer(make())).toBe('Get all 3 Administration modules FREE when your monthly subscription reaches ₹7,000.');
    expect(adminOffer(make({ adminRuleEnabled: false }))).toBeNull();
  });
  it('picks what a module needs, and drops what needs it', () => {
    const c = make();
    expect(pickModules(c, [], ['quotes'], true)).toMatchObject({ next: ['quotes', 'projects'], also: [{ key: 'projects' }] });
    expect(pickModules(c, ['quotes', 'projects', 'leads'], ['projects'], false).next).toEqual(['leads']);
    expect(pickModules(c, [], ['unpriced', 'users'], true).next).toEqual([]);
  });
});

describe('settings', () => {
  it('keeps what is not sent and refuses wrong numbers', () => {
    expect(parseModulePricingSettings({ userPrice: '149.999' })).toMatchObject({ userPrice: 150, storagePrice: 10, adminRuleEnabled: true });
    for (const bad of [{ userPrice: -1 }, { userPrice: '' }, { minUsers: 0 }, { includedStorageGb: 1.5 }, { adminThreshold: 'x' }]) expect(() => parseModulePricingSettings(bad)).toThrow(ModulePricingError);
  });
});

describe('starting prices', () => {
  it('shares a commercial price between its modules and leaves one without a price unset', () => {
    const sections: ScreenSection[] = [{ label: 'A', items: [item('a1', 'a'), item('a2', 'a'), item('a3', 'a'), item('b', 'b'), item('c', 'c'), item('core', null)] }];
    expect([...startingModulePrices(sections, new Map([['a', 999], ['b', 0]]))]).toEqual([['a1', 330], ['a2', 330], ['a3', 330], ['b', 0]]);
  });
  it('uses today’s rules for features that had no price of their own', () => {
    const f = (key: string, unitPrice: number, priced = true) => ({ key, kind: 'feature' as const, unitPrice, priced });
    const out = commercialPrices([f('tms', 999), f('expenses', 599), f('leads', 0, false), f('quotations', 0, false)]);
    expect(Object.fromEntries(out)).toEqual({ tms: 999, expenses: 599, leads: 0, quotations: 599 });
  });
});

describe('the organization’s billing after activation', () => {
  const bill = priceModules(make(), sel({ modules: ['leads', 'quotes', 'projects', 'audit'], cycle: 'yearly' }), { type: 'amount', value: 100 });
  const discount = { type: 'amount' as const, value: 100 };
  const profile = subscriptionProfile(bill, ['leads', 'quotations', 'projects', 'auditLog', 'interior'], { discount, tiers: DEFAULT_PRICING_RULES.tiers, by: 'x', at: new Date(0) });
  const read = readOrgBilling(profile);

  it('is billed exactly the agreed monthly amount, and extra users at the agreed rate', () => {
    const at = (employees: number) => orgMonthlyBill({ plan: null, custom: read.custom, addOns: read.addOns, employees, lock: read.lock, discount: read.discount }).total;
    expect(at(10)).toBe(bill.monthlySubtotal);
    expect(at(12)).toBe(bill.monthlySubtotal + 200);
  });
  it('keeps the yearly discount it was agreed at and unlocks every picked module', () => {
    expect([profile.plan, read.cycle, read.lock?.annualDiscountPct]).toEqual([CUSTOM_PLAN_ID, 'yearly', 10]);
    expect(read.custom?.modules).toEqual(['leads', 'quotations', 'projects', 'auditLog']);
    expect(read.addOns).toEqual([{ key: 'module:interior', priceMonthly: 0 }]);
  });
});

describe('module quotations', () => {
  const raw = { customerName: ' QA_TEST_Acme ', selection: sel({ cycle: 'yearly' }), discount: { type: 'percent', value: '10' }, services: [{ description: 'Support', amount: '500' }, { description: 'Empty', amount: '' }], oneTime: [{ description: 'Setup', amount: '5000' }] };

  it('costs the same as the subscription when nothing is added', () => {
    const bill = priceModules(make(), sel({ cycle: 'yearly' }));
    expect(quoteOf(bill, [], [])).toMatchObject({ monthlySubtotal: bill.monthlySubtotal, yearlyDiscount: bill.yearlyDiscount, gst: bill.gst, total: bill.total, renewal: bill.total });
  });

  it('adds monthly and one-time charges; the yearly discount leaves one-time charges alone', () => {
    const input = parseModuleQuote(make(), raw);
    expect(input.customerName).toBe('QA_TEST_Acme');
    expect(input.services).toEqual([{ key: 'services-1', description: 'Support', amount: 500 }]);
    const q = priceModuleQuote(make(), input);
    expect(q.monthlySubtotal).toBe(2300); // 2000 − 10% + 500
    expect(q.yearlyDiscount).toBe(2760);
    expect(q.taxable).toBe(24840 + 5000);
    expect(q.total).toBe(35211.2);
    expect(q.renewal).toBe(29311.2);
    expect(isModuleQuote(JSON.parse(JSON.stringify(q)))).toBe(true);
    expect(isModuleQuote({ planName: 'Growth', lines: [] })).toBe(false);
  });

  it('ignores prices sent along and refuses bad input', () => {
    const q = priceModuleQuote(make(), parseModuleQuote(make(), { ...raw, total: 1, bill: { total: 1 } }));
    expect(q.total).toBe(35211.2);
    const bad = (over: object) => () => parseModuleQuote(make(), { ...raw, ...over });
    expect(bad({ customerName: '' })).toThrow(/Customer name/);
    expect(bad({ selection: sel({ modules: ['unpriced'] }) })).toThrow(/Price on request/);
    expect(bad({ selection: { planId: 'growth' } })).toThrow(/at least one module/);
    expect(bad({ discount: { type: 'percent', value: 120 } })).toThrow(/100%/);
    expect(bad({ oneTime: [{ description: '', amount: '10' }] })).toThrow(/describe it/);
    expect(bad({ oneTime: [{ description: 'Setup', amount: '-10' }] })).toThrow(ModulePricingError);
  });
});
