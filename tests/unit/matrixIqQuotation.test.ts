import { describe, expect, it } from 'vitest';
import { matrixIqResult } from '../../lib/matrixIqQuotation';
import { DEFAULT_MODULE_PRICING, priceModules, type ModulePricingCatalog, type PricedModule } from '../../lib/platform/modulePricing';
import { subscriptionChange, subscriptionLabel } from '../../lib/platform/pricingShared';

const mod = (key: string, price: number, isAdmin = false): PricedModule => ({
  key, name: key, department: isAdmin ? 'Administration' : 'Sales', description: '', isAdmin, included: false, price, status: 'active', requires: [], blocked: null, updatedAt: null, updatedBy: ''
});
const catalog: ModulePricingCatalog = {
  modules: [mod('Leads', 1500), mod('Quotations', 999.99), mod('Roles', 0, true)],
  settings: { ...DEFAULT_MODULE_PRICING, includedStorageGb: 10, installationCloud: 0 },
  yearlyDiscountPct: 15,
  gstRate: 18
};
const pick = (modules: string[], cycle: 'monthly' | 'yearly', users = 7, storageGb = 23) => priceModules(catalog, { modules, users, storageGb, cycle, hosting: 'cloud' });

describe('a MatrixIQ subscription on a sales quotation', () => {
  it('has one line each for modules, Administration, users and storage, before GST', () => {
    const r = matrixIqResult(pick(['Leads', 'Roles'], 'monthly'), 3);
    expect(r.lineItems.map((l) => [l.qty, l.unit, l.rate, l.amount])).toEqual([[3, 'Month', 1500, 4500], [3, 'Month', 1000, 3000], [3, 'Month', 700, 2100], [3, 'Month', 130, 390]]);
    expect(r.subtotal).toBe(9990);
    expect(r.label).toBe('MatrixIQ — 2 modules, 7 users');
  });

  it('adds up to the bill for yearly payment, to the paisa', () => {
    const bill = pick(['Leads', 'Quotations', 'Roles'], 'yearly');
    const r = matrixIqResult(bill, 2);
    expect(r.subtotal).toBeCloseTo(bill.taxable * 2, 2);
    expect(r.lineItems.reduce((s, l) => s + l.amount, 0)).toBeCloseTo(r.subtotal, 2);
    expect(r.lineItems[0].description).toContain('yearly, 15% discount');
  });

  it('says Administration is free once the threshold is reached', () => {
    const r = matrixIqResult(pick(['Leads', 'Roles'], 'monthly', 70), 1);
    expect(r.lineItems[1]).toMatchObject({ description: 'MatrixIQ Administration — Roles (free)', amount: 0 });
  });

  it('adds the installation once, however many months are quoted, and states the AMC for an own database', () => {
    const withInstallation = { ...catalog, settings: { ...catalog.settings, installationCloud: 25000 } };
    const at = (hosting: 'cloud' | 'onprem', modules = ['Leads']) => matrixIqResult(priceModules(withInstallation, { modules, users: 7, storageGb: 10, cycle: 'monthly', hosting }), 3);
    expect(at('cloud').lineItems.at(-1)).toMatchObject({ qty: 1, rate: 25000, amount: 25000, unit: 'One time' });
    expect(at('cloud').subtotal).toBe(3 * (1500 + 700) + 25000);
    expect(at('onprem').lineItems.at(-1)).toMatchObject({ amount: 75000, description: expect.stringContaining('20% of the installation charge a year') });
    expect(at('cloud', []).lineItems).toEqual([]);
  });

  it('has no lines until a module is picked', () => {
    expect(matrixIqResult(pick([], 'monthly'), 1)).toMatchObject({ lineItems: [], subtotal: expect.any(Number) });
    expect(matrixIqResult(pick([], 'yearly'), 0).subtotal).toBe(0);
  });
});

describe('how a subscription is named', () => {
  it('never shows the old price list names', () => {
    expect(subscriptionLabel('custom')).toBe('Module-based');
    expect(subscriptionLabel('growth')).toBe('Earlier subscription');
    expect(subscriptionLabel(null)).toBe('No subscription');
    expect(subscriptionChange('growth', 'custom')).toBe('Earlier subscription → Module-based');
    expect(subscriptionChange('starter', 'growth')).toBe('Earlier subscription');
  });
});
