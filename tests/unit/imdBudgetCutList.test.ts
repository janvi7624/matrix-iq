import { describe, expect, it } from 'vitest';
import { fitBudget } from '../../lib/imd/budget';
import { cutList, sheetsFor, type CutMaterial } from '../../lib/imd/cutList';
import { priceDesign, type OptionGroup, type PricingCatalogItem, type PricingRoomItem } from '../../lib/imd/pricing';

const finish: OptionGroup = { key: 'f', label: 'Finish', required: true, choices: [{ key: 'good', label: 'Good: A', price_delta: 0 }, { key: 'better', label: 'Better: B', price_delta: 200 }, { key: 'best', label: 'Best: C', price_delta: 600 }] };
const item = (id: string, rate = 1000): PricingCatalogItem => ({ id, name: id, pricing_method: 'fixed', unit: 'nos', rate, gst_percent: 0, option_groups: [finish] });
const row = (id: string, f: string, more: Partial<PricingRoomItem> = {}): PricingRoomItem => ({ id, room: 'Living', catalogItem: item(id), qty: 1, options: { f }, ...more });
const price = (r: PricingRoomItem[]) => priceDesign(r, [], {});
const applied = (rows: PricingRoomItem[], fit: ReturnType<typeof fitBudget>) => price(rows.map((r) => ({ ...r, options: fit.changes.find((c) => c.id === r.id)?.options ?? r.options }))).totals.grand_total;

describe('fitting a budget', () => {
  it('steps down as few finishes as it takes, and its total is the real price', () => {
    const rows = [row('a', 'best'), row('b', 'better'), row('c', 'best', { qty: 3 })];
    const fit = fitBudget(rows, price, 7600);
    expect(fit).toMatchObject({ before: 7600, fits: true, changes: [] });
    const less = fitBudget(rows, price, 7450);
    expect(less).toMatchObject({ after: 7400, fits: true });
    expect(less.changes).toMatchObject([{ id: 'b', from: 'Better: B', to: 'Good: A', change: -200 }]);
    const far = fitBudget(rows, price, 6000);
    expect(far.fits).toBe(true);
    expect(applied(rows, far)).toBe(far.after);
  });
  it('says how low it can go when finishes are not enough', () => {
    const fit = fitBudget([row('a', 'best'), row('b', 'good')], price, 1500);
    expect(fit).toMatchObject({ fits: false, after: 2000, lowest: 2000 });
  });
  it('leaves chosen rooms and hand-typed rates alone', () => {
    const rows = [row('a', 'best', { room: 'Bedroom' }), row('b', 'best'), row('c', 'best', { rate_override: 1600 })];
    const fit = fitBudget(rows, price, 100, new Set(['Bedroom']));
    expect(fit.changes.map((c) => c.id)).toEqual(['b']);
    expect(fit.lowest).toBe(1600 + 1000 + 1600);
  });
  it('upgrades with the money left, never over the budget', () => {
    const rows = [row('a', 'good'), row('b', 'good', { qty: 2 })];
    const fit = fitBudget(rows, price, 3650);
    expect(fit).toMatchObject({ before: 3000, after: 3600, fits: true });
    expect(applied(rows, fit)).toBe(3600);
  });
  it('counts margin, discount, installation and GST', () => {
    const real = (r: PricingRoomItem[]) => priceDesign(r.map((x) => ({ ...x, gst_percent: 18 })), [], { marginPercent: 12, discountPercent: 7, installationPercent: 5 });
    const rows = Array.from({ length: 12 }, (_, i) => row(`i${i}`, ['good', 'better', 'best'][i % 3], { catalogItem: item(`i${i}`, 900 + i * 37), qty: 1 + (i % 4) }));
    const before = real(rows).totals.grand_total;
    for (const share of [0.85, 0.95, 1, 1.1]) {
      const fit = fitBudget(rows, real, before * share);
      expect(fit.after).toBe(real(rows.map((r) => ({ ...r, options: fit.changes.find((c) => c.id === r.id)?.options ?? r.options }))).totals.grand_total);
      expect(fit.fits).toBe(fit.after <= before * share);
      expect(fit.fits || fit.after === fit.lowest).toBe(true);
    }
  });
});

describe('cutting list', () => {
  const mats: CutMaterial[] = [
    { id: 'ply', name: 'Ply 18', kind: 'board', rate: 100, rate_unit: 'sqft', thickness_mm: 18 }, { id: 'lam', name: 'Walnut', kind: 'laminate', rate: 50, rate_unit: 'sqft', has_grain: true },
    { id: 'eb', name: 'Edge 2 mm', kind: 'edge_band', rate: 18, rate_unit: 'rmt' }
  ];
  const base = { ...item('Base cabinet'), pricing_method: 'panel' as const, option_groups: [], width_mm: 600, height_mm: 720, depth_mm: 560, construction: { shutters: 2, shelves: 1, back: true } };
  const line = (more: Partial<PricingRoomItem> = {}) => ({ id: '1', room: 'Kitchen', catalogItem: base, qty: 2, materials: { carcass: 'ply', shutter: 'ply', finish: 'lam', edge_band: 'eb' }, ...more });

  it('lists every piece for the whole quantity', () => {
    const { rows, bands, missing } = cutList([line()], mats);
    expect(rows.map((r) => [r.part, r.length, r.width, r.qty, r.edges, r.finish])).toEqual([
      ['Side', 720, 560, 4, 'One, along the length', ''], ['Top / Bottom', 564, 560, 4, 'One, along the length', ''], ['Shelf', 564, 540, 2, 'One, along the length', ''],
      ['Back', 720, 600, 2, 'None', ''], ['Shutter', 717, 297, 4, 'All four', 'Walnut']
    ]);
    expect(bands).toEqual([{ name: 'Edge 2 mm', metres: 14.4 }]);
    expect(missing).toEqual([]);
  });
  it('covers the same board area as the price, before wastage', () => {
    const { rows } = cutList([line()], mats);
    const listed = rows.reduce((s, r) => s + (r.length * r.width * r.qty) / 92903.04, 0);
    expect(listed).toBeCloseTo(priceDesign([line()], mats).materials.find((m) => m.material_id === 'ply')!.quantity, 0);
  });
  it('asks for each missing board once', () => {
    const { warnings } = priceDesign([line({ materials: {} })], mats);
    expect(new Set(warnings).size).toBe(warnings.length);
  });
  it('names what it leaves out: fixed-price cabinets and boards not chosen', () => {
    const fixed = { ...item('Wardrobe'), item_type: 'wardrobe' };
    const list = cutList([line({ materials: {} }), { ...line(), catalogItem: fixed }, { ...line(), catalogItem: item('Sofa') }, { ...line(), catalogItem: null }], mats);
    expect(list).toMatchObject({ skipped: ['Wardrobe'], missing: ['Base cabinet'], sheets: [] });
  });
  it('cuts a fixed-price cabinet from its board details without touching the price', () => {
    const plain = { ...item('Wardrobe', 5000), item_type: 'wardrobe', width_mm: 1000, height_mm: 2000, depth_mm: 600 };
    const known = { ...plain, construction: { shutters: 2, shelves: 3, back: true } };
    const r = (catalogItem: typeof plain) => line({ catalogItem, options: { f: 'better' }, materials: { carcass: 'ply' } });
    const { rows, skipped } = cutList([r(known)], mats);
    expect(skipped).toEqual([]);
    expect(rows.map((x) => [x.part, x.qty, x.finish])).toEqual([['Side', 4, ''], ['Top / Bottom', 4, ''], ['Shelf', 6, ''], ['Back', 2, ''], ['Shutter', 4, 'Better: B']]);
    expect(priceDesign([r(known)], mats).totals).toEqual(priceDesign([r(plain)], mats).totals);
    expect(cutList([r({ ...known, item_type: 'other' })], mats)).toMatchObject({ rows: [], skipped: [] });
  });
  it('counts sheets with the saw cut, the grain and pieces that do not fit', () => {
    const S: [number, number] = [2440, 1220];
    expect(sheetsFor([{ length: 1218, width: 606, qty: 4 }], S, false).sheets).toBe(1);
    expect(sheetsFor([{ length: 1220, width: 610, qty: 4 }], S, false).sheets).toBe(2); // three to a sheet, turned
    expect(sheetsFor([{ length: 1000, width: 2000, qty: 1 }], S, false)).toMatchObject({ sheets: 1, tooBig: 0 });
    expect(sheetsFor([{ length: 1000, width: 2000, qty: 1 }], S, true)).toMatchObject({ sheets: 0, tooBig: 1 });
    expect(sheetsFor([], S, false)).toEqual({ sheets: 0, tooBig: 0, layouts: [] });
  });
});
