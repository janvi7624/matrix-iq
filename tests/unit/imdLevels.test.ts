import { describe, expect, it } from 'vitest';
import { compareLevels, optionsAt } from '../../lib/imd/levels';
import { priceDesign, type OptionGroup, type PricingCatalogItem, type PricingRoomItem } from '../../lib/imd/pricing';

const finish: OptionGroup = {
  key: 'finish_level', label: 'Finish', required: true,
  choices: [{ key: 'good', label: 'Good: Laminate', price_delta: 0 }, { key: 'better', label: 'Better: Veneer', price_delta: 200 }, { key: 'best', label: 'Best: Solid teak', price_delta: 600 }]
};
const item = (id: string, groups: OptionGroup[] = [finish], gst = 18): PricingCatalogItem => ({ id, name: id, pricing_method: 'fixed', unit: 'nos', rate: 1000, gst_percent: gst, option_groups: groups });
const row = (id: string, c: PricingCatalogItem, more: Partial<PricingRoomItem> = {}): PricingRoomItem => ({ id, room: 'Living', catalogItem: c, qty: 1, options: { finish_level: 'good' }, ...more });
const settings = { discountPercent: 10, installationPercent: 5, marginPercent: 7 };
const price = (rows: PricingRoomItem[]) => priceDesign(rows, [], settings);
const compare = (rows: PricingRoomItem[]) => compareLevels(rows, price);

describe('Good / Better / Best', () => {
  it('prices the design as if every item had been switched to the level', () => {
    const rows = [row('a', item('Sofa'), { qty: 2 }), row('b', item('Table', [finish], 28), { room: 'Dining' }), row('c', item('Lamp', []), { options: {} })];
    const c = compare(rows)!;
    const by = (key: string) => price(rows.map((r) => (r.id === 'c' ? r : { ...r, options: { finish_level: key } }))).totals.grand_total;
    expect(c.totals.map((t) => t.grand_total)).toEqual([by('good'), by('better'), by('best')]);
    expect(c.totals[0].grand_total).toBe(price(rows).totals.grand_total);
    expect(c).toMatchObject({ chosen: 'good', same: 1, typed: 0 });
    expect(c.items).toEqual([{ name: 'Sofa', qty: 2, finishes: ['Laminate', 'Veneer', 'Solid teak'] }, { name: 'Table', qty: 1, finishes: ['Laminate', 'Veneer', 'Solid teak'] }]);
  });

  it('rooms and installation add up to each grand total', () => {
    const c = compare([row('a', item('Sofa')), row('b', item('Table'), { room: 'Dining' })])!;
    expect(c.rooms.map((r) => r.name)).toEqual(['Living', 'Dining', 'Services']);
    c.totals.forEach((t, i) => expect(c.rooms.reduce((s, r) => s + r.amounts[i], 0)).toBeCloseTo(t.grand_total, 2));
  });

  it('says when the finishes are a mix', () => {
    expect(compare([row('a', item('Sofa')), row('b', item('Table'), { options: { finish_level: 'best' } })])!.chosen).toBeNull();
  });

  it('is absent when nothing has levels', () => {
    const colours: OptionGroup = { key: 'c', label: 'Colour', required: true, choices: [{ key: 'w', label: 'White', price_delta: 0 }, { key: 'b', label: 'Best seller oak', price_delta: 50 }] };
    expect(compare([row('a', item('Lamp', []))])).toBeNull();
    expect(compare([row('a', item('Lamp', [colours]))])).toBeNull();
    expect(compare([])).toBeNull();
  });

  it('keeps an item with a hand-typed price as it is, and counts it', () => {
    const typed = row('b', item('Table'), { rate_override: 5000 });
    expect(optionsAt(typed, [finish], 'best')).toEqual({ finish_level: 'good' });
    const c = compare([row('a', item('Sofa'), { options: { finish_level: 'best' } }), typed])!;
    expect(c).toMatchObject({ chosen: 'best', same: 1, typed: 1 });
    expect(compare([typed])).toBeNull();
  });

  it('reads levels from names staff type, and falls back when one is missing', () => {
    const g: OptionGroup = { key: 'top', label: 'Top', required: true, choices: [{ key: 'good_granite', label: 'Good - Granite', price_delta: 0 }, { key: 'best_quartz', label: 'BEST: Quartz', price_delta: 900 }] };
    expect((['good', 'better', 'best'] as const).map((l) => optionsAt({ options: {} }, [g], l).top)).toEqual(['good_granite', 'good_granite', 'best_quartz']);
    expect(compare([row('a', item('Counter', [g]), { options: {} })])!.items[0].finishes).toEqual(['Granite', 'Granite', 'Quartz']);
  });

  it('leaves other options alone, and an optional group that was left out', () => {
    const optional = { ...finish, key: 'extra', required: false };
    const handle: OptionGroup = { key: 'handle', label: 'Handle', choices: [{ key: 'knob', label: 'Knob', price_delta: 5 }] };
    expect(optionsAt({ options: { finish_level: 'good', handle: 'knob' } }, [finish, optional, handle], 'best')).toEqual({ finish_level: 'best', handle: 'knob' });
  });
});
