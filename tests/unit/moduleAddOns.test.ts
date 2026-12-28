import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addOnModuleKey,
  isAddOnKey,
  moduleAddOnItems,
  orgMonthlyBill,
  parseOrgBillingInput,
  readOrgBilling,
  type SellableModule
} from '../../lib/platform/pricingShared';
import { notBilledGrants, notBilledModuleAddOns, subscriptionLines, type PricedGrant } from '../../lib/platform/invoiceRules';

// Module Master modules sold as add-ons at their list price
// (docs/enterprise-saas-audit.md §21): which modules are offered, how the
// 'module:<key>' add-on is billed, when it isn't, and that it unlocks the module.
// lib/platform/entitlementStore runs for real below, on a fake database.

const st = vi.hoisted(() => ({
  profile: {} as Record<string, unknown>,
  modules: [] as Record<string, unknown>[],
  overrides: [] as Record<string, unknown>[]
}));

vi.mock('../../lib/db', () => ({
  isUuid: () => true,
  db: {},
  sequelize: {
    query: async (sql: string) => {
      if (sql.includes('INSERT INTO platform_modules')) return [];
      if (sql.startsWith('SELECT * FROM platform_modules')) return st.modules;
      if (sql.startsWith('SELECT key, nav_keys, route_prefixes FROM platform_modules')) return st.modules;
      if (sql.trimStart().startsWith('UPDATE platform_modules')) return [];
      if (sql.startsWith('SELECT profile FROM organizations')) return [{ profile: st.profile }];
      if (sql.startsWith('SELECT * FROM organization_module_entitlements')) return st.overrides;
      throw new Error(`unexpected SQL: ${sql.slice(0, 80)}`);
    }
  }
}));
vi.mock('../../lib/platform/planStore', () => ({
  getPlatformPlan: async (id: string) => (id === 'fleet-plan' ? { id, modules: ['fleet'] } : { id, modules: [] })
}));

const mod = (over: Partial<SellableModule>): SellableModule => ({
  key: 'fleet',
  name: 'Fleet',
  description: 'Vehicles and trips',
  status: 'active',
  availability: 'platform',
  priceMonthly: 1500,
  ...over
});

describe('add-on keys', () => {
  it('module:<key> is an add-on for a Module Master module that is not a built-in feature', () => {
    expect(isAddOnKey('module:fleet')).toBe(true);
    expect(isAddOnKey('module:assetTracking')).toBe(true);
    expect(isAddOnKey('module:expenses')).toBe(false); // built-in: sold by its own key
    expect(isAddOnKey('module:Fleet')).toBe(false);
    expect(isAddOnKey('module:')).toBe(false);
    expect(isAddOnKey('fleet')).toBe(false);
    expect(isAddOnKey('expenses')).toBe(true);
    expect(isAddOnKey('custom:storage')).toBe(true);
  });

  it('knows which module each add-on unlocks', () => {
    expect(addOnModuleKey('module:fleet')).toBe('fleet');
    expect(addOnModuleKey('expenses')).toBe('expenses');
    expect(addOnModuleKey('custom:storage')).toBeNull();
    expect(addOnModuleKey('module:expenses')).toBeNull();
  });
});

describe('which Module Master modules are offered', () => {
  it('a live, priced module for everyone, at its list price per month', () => {
    expect(moduleAddOnItems([mod({})])).toEqual([
      { key: 'module:fleet', name: 'Fleet', description: 'Vehicles and trips', kind: 'module', group: 'Module Master', charge: 'flat', unitCost: 0, unitPrice: 1500, autoPrice: false, active: true }
    ]);
    expect(moduleAddOnItems([mod({ availability: 'shared', priceMonthly: 0 })])[0]).toMatchObject({ unitPrice: 0, active: true });
  });

  it('not a built-in feature, an unpriced module, one built for one organization, a draft or an archived one', () => {
    expect(
      moduleAddOnItems([
        mod({ key: 'expenses' }),
        mod({ key: 'a1', priceMonthly: null }),
        mod({ key: 'a2', availability: 'org_specific' }),
        mod({ key: 'a3', status: 'draft' }),
        mod({ key: 'a4', status: 'archived' })
      ])
    ).toEqual([]);
  });

  it('a deprecated module is no longer offered, but stays for whoever has it', () => {
    expect(moduleAddOnItems([mod({ status: 'deprecated' })])[0]).toMatchObject({ key: 'module:fleet', active: false });
  });
});

describe('the organization’s bill', () => {
  const plan = { price_monthly: 1000, included_users: 10, extra_user_price: 0, modules: [] };

  it('a module add-on is charged at the price agreed for this organization', () => {
    const bill = orgMonthlyBill({ plan, addOns: [{ key: 'module:fleet', priceMonthly: 1200 }], employees: 3 });
    expect(bill.addOns).toEqual([{ key: 'module:fleet', priceMonthly: 1200, amount: 1200, multiplier: 1 }]);
    expect(bill.total).toBe(2200);
  });

  it('not when the plan already includes the module', () => {
    const bill = orgMonthlyBill({ plan: { ...plan, modules: ['fleet'] as never }, addOns: [{ key: 'module:fleet', priceMonthly: 1200 }], employees: 3 });
    expect(bill.addOns).toEqual([]);
    expect(bill.total).toBe(1000);
  });

  it('the plan control accepts it when offered, and refuses it when the plan has the module or it is not offered', () => {
    const sellable = new Map([['module:fleet', 'Fleet']]);
    expect(parseOrgBillingInput({ addOns: [{ key: 'module:fleet', priceMonthly: '1400' }] }, false, [], sellable).addOns).toEqual([{ key: 'module:fleet', priceMonthly: 1400 }]);
    expect(parseOrgBillingInput({ addOns: [{ key: 'module:fleet', priceMonthly: 1400 }] }, false, ['fleet' as never], sellable).addOns).toEqual([]);
    expect(parseOrgBillingInput({ addOns: [{ key: 'module:other', priceMonthly: 1400 }] }, false, [], sellable).addOns).toEqual([]);
  });

  it('is kept when the profile is read back', () => {
    expect(readOrgBilling({ addOns: [{ key: 'module:fleet', priceMonthly: 900 }, { key: 'module:expenses', priceMonthly: 5 }] }).addOns).toEqual([{ key: 'module:fleet', priceMonthly: 900 }]);
  });
});

describe('invoice lines', () => {
  const bill = orgMonthlyBill({
    plan: { price_monthly: 1000, included_users: 10, extra_user_price: 0, modules: [] },
    addOns: [
      { key: 'module:fleet', priceMonthly: 1500 },
      { key: 'expenses', priceMonthly: 300 }
    ],
    employees: 3
  });
  const names = new Map([['module:fleet', 'Fleet'], ['expenses', 'Expenses']]);
  const grant = (moduleKey: string, priceMonthly = 700): PricedGrant => ({ moduleKey, moduleName: moduleKey, priceMonthly, source: 'assigned' });

  it('a module add-on is its own recurring add-on line', () => {
    const lines = subscriptionLines({ planName: 'Pro', bill, addOnNames: names, grants: [], customizations: [] });
    expect(lines.find((l) => l.sourceRef === 'addon:module:fleet')).toMatchObject({ kind: 'addon', description: 'Add-on: Fleet', quantity: 1, unitPrice: 1500, amount: 1500, recurring: true });
  });

  it('an add-on the organization can’t use is left out', () => {
    const lines = subscriptionLines({ planName: 'Pro', bill, addOnNames: names, grants: [], customizations: [], notBilled: new Map([['module:fleet', 'archived']]) });
    expect(lines.map((l) => l.sourceRef)).toEqual(['plan', 'addon:expenses']);
  });

  it('a priced grant for a module already billed as an add-on is not charged again', () => {
    const lines = subscriptionLines({ planName: 'Pro', bill, addOnNames: names, grants: [grant('fleet'), grant('expenses'), grant('crm')], customizations: [] });
    expect(lines.filter((l) => l.kind === 'module').map((l) => l.sourceRef)).toEqual(['module:crm']);
  });

  it('a grant listed as not billed is left out; the others stay (§23)', () => {
    const lines = subscriptionLines({ planName: 'Pro', bill, addOnNames: names, grants: [grant('crm'), grant('yard')], customizations: [], notBilledGrants: new Map([['crm', 'restricted']]) });
    expect(lines.filter((l) => l.kind === 'module').map((l) => l.sourceRef)).toEqual(['module:yard']);
  });

  it('notBilledGrants: by module key, with the same reasons as add-ons; never for a module the organization can use', () => {
    const r = (entitled: boolean, blockedBy: string | null = null) => ({ entitled, blockedBy });
    const out = notBilledGrants([{ moduleKey: 'ok' }, { moduleKey: 'res' }, { moduleKey: 'gone' }], new Map([['ok', r(true)], ['res', r(false, 'restricted')]]));
    expect(Object.fromEntries(out)).toEqual({ res: 'the module is restricted for this organization', gone: 'the module is no longer in the Module Master' });
  });

  it('but it is, when the add-on itself isn’t billed this month', () => {
    const lines = subscriptionLines({ planName: 'Pro', bill, addOnNames: names, grants: [grant('fleet')], customizations: [], notBilled: new Map([['module:fleet', 'x']]) });
    expect(lines.filter((l) => l.kind === 'module').map((l) => l.sourceRef)).toEqual(['module:fleet']);
  });
});

describe('when a module add-on isn’t charged', () => {
  const addOns = [{ key: 'module:ma' }, { key: 'module:mb' }, { key: 'module:mc' }, { key: 'module:md' }, { key: 'module:me' }, { key: 'module:gone' }, { key: 'expenses' }];
  const r = (entitled: boolean, blockedBy: string | null = null) => ({ entitled, blockedBy });
  const entitlements = new Map([
    ['ma', r(true)],
    ['mb', r(false, 'not-live')],
    ['mc', r(false, 'restricted')],
    ['md', r(false, 'dependency')],
    ['me', r(false, 'not-owner')],
    ['expenses', r(false, 'not-live')]
  ]);

  it('while the organization can’t use the module, with the reason; never for one it can, or a built-in feature', () => {
    expect(Object.fromEntries(notBilledModuleAddOns(addOns, entitlements))).toEqual({
      'module:mb': 'the module is not active in the Module Master',
      'module:mc': 'the module is restricted for this organization',
      'module:md': 'the module needs a module this organization does not have',
      'module:me': 'the module is built for another organization',
      'module:gone': 'the module is no longer in the Module Master'
    });
  });
});

describe('a module add-on unlocks the module', () => {
  const row = (key: string, over: Record<string, unknown> = {}) => ({
    key, name: key, description: '', category: 'General', version: '1.0.0', status: 'active', tier: 'standard', availability: 'platform',
    owner_organization_id: null, price_monthly: 1500, depends_on: [], nav_keys: [], route_prefixes: [], sort: 0, ...over
  });
  const ORG = '22222222-2222-4222-8222-222222222222';

  beforeEach(async () => {
    st.modules = [row('fleet'), row('yard')];
    st.overrides = [];
    const { entitlementCache } = await import('../../lib/platform/entitlementCache');
    entitlementCache.clear();
    globalThis.__mxModuleCache = undefined;
  });

  it('as an add-on source; another module stays locked', async () => {
    st.profile = { plan: 'basic', addOns: [{ key: 'module:fleet', priceMonthly: 1500 }] };
    const { resolveOrgEntitlements } = await import('../../lib/platform/entitlementStore');
    const resolved = await resolveOrgEntitlements(ORG);
    expect(resolved.get('fleet')).toMatchObject({ entitled: true, sources: ['addon'] });
    expect(resolved.get('yard')).toMatchObject({ entitled: false, sources: [] });
  });

  it('a non-module add-on unlocks nothing', async () => {
    st.profile = { plan: 'basic', addOns: [{ key: 'custom:storage', priceMonthly: 100 }] };
    const { resolveOrgEntitlements } = await import('../../lib/platform/entitlementStore');
    const resolved = await resolveOrgEntitlements(ORG);
    expect([...resolved.values()].filter((m) => m.sources.includes('addon'))).toEqual([]);
  });
});
