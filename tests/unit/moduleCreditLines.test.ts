import { describe, expect, it } from 'vitest';
import { moduleCreditLines } from '../../lib/platform/invoiceRules';

describe('moduleCreditLines — plan modules turned off lower the bill', () => {
  it('credits each module at its price, as a negative recurring module line', () => {
    const lines = moduleCreditLines([{ moduleKey: 'leads', moduleName: 'Leads & CRM', priceMonthly: 2000 }], 10000);
    expect(lines).toEqual([{ kind: 'module', description: 'Module turned off: Leads & CRM', quantity: 1, unitPrice: -2000, recurring: true, sourceRef: 'module-off:leads' }]);
  });
  it('never credits more in total than the plan price', () => {
    const lines = moduleCreditLines([
      { moduleKey: 'a', moduleName: 'A', priceMonthly: 6000 },
      { moduleKey: 'b', moduleName: 'B', priceMonthly: 6000 }
    ], 10000);
    expect(lines.map((l) => l.unitPrice)).toEqual([-6000, -4000]);
  });
  it('skips unpriced modules and a free plan', () => {
    expect(moduleCreditLines([{ moduleKey: 'a', moduleName: 'A', priceMonthly: 0 }], 10000)).toEqual([]);
    expect(moduleCreditLines([{ moduleKey: 'a', moduleName: 'A', priceMonthly: 500 }], 0)).toEqual([]);
  });
});
