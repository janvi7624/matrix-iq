import { describe, expect, it } from 'vitest';
import { cutList, sheetsFor, type CutMaterial } from '../../lib/imd/cutList';
import { buildCutPlanPdf } from '../../lib/imd/cutPlanPdf';
import { priceDesign, type PricingRoomItem } from '../../lib/imd/pricing';
import { purchaseList } from '../../lib/imd/purchase';
import { roomFit } from '../../lib/imd/roomFit';

const mats: CutMaterial[] = [{ id: 'ply', name: 'Ply 18', kind: 'board', rate: 100, rate_unit: 'sqft', thickness_mm: 18 }, { id: 'eb', name: 'Edge 2 mm', kind: 'edge_band', rate: 18, rate_unit: 'rmt' }];
const base = { id: 'b', name: 'Base cabinet', item_type: 'cabinet', pricing_method: 'panel' as const, unit: 'nos', rate: 0, gst_percent: 18, width_mm: 600, height_mm: 720, depth_mm: 560, construction: { shutters: 2, shelves: 1, back: true }, hardware: [{ name: 'Hinge', qty: 4, rate: 90 }] };
const line = (more: Partial<PricingRoomItem> = {}): PricingRoomItem => ({ id: '1', room: 'Kitchen', catalogItem: base, qty: 2, materials: { carcass: 'ply', edge_band: 'eb' }, ...more });

describe('sheet layout', () => {
  const S: [number, number] = [2440, 1220];
  it('places every piece once, inside the sheet, a saw cut apart', () => {
    const sizes = [[2100, 600, 5], [564, 560, 9], [717, 297, 14], [300, 90, 23], [1200, 1200, 2], [150, 900, 7]];
    for (const grain of [true, false]) {
      const pieces = sizes.map(([length, width, qty], i) => ({ length, width, qty, no: i + 1 }));
      const { sheets, layouts, tooBig } = sheetsFor(pieces, S, grain);
      expect(tooBig).toBe(0);
      expect(layouts.reduce((s, l) => s + l.count, 0)).toBe(sheets);
      for (const p of pieces) expect(layouts.reduce((s, l) => s + l.count * l.placed.filter((x) => x.no === p.no).length, 0)).toBe(p.qty);
      for (const { placed } of layouts) placed.forEach((a, i) => {
        expect(a.x >= 0 && a.y >= 0 && a.x + a.l <= S[0] && a.y + a.w <= S[1]).toBe(true);
        const p = pieces[a.no - 1];
        expect(grain ? [a.l, a.w] : [a.l, a.w].sort((x, y) => x - y)).toEqual(grain ? [p.length, p.width] : [p.length, p.width].sort((x, y) => x - y));
        for (const b of placed.slice(i + 1)) expect(a.x + a.l + 4 <= b.x || b.x + b.l + 4 <= a.x || a.y + a.w + 4 <= b.y || b.y + b.w + 4 <= a.y).toBe(true);
      });
    }
  });
  it('shows sheets cut the same way once', () => {
    expect(sheetsFor([{ length: 2400, width: 1200, qty: 3, no: 1 }], S, true).layouts).toEqual([{ count: 3, placed: [{ no: 1, x: 0, y: 0, l: 2400, w: 1200 }] }]);
  });
  it('makes a PDF page for each different sheet and one for the pieces', async () => {
    const list = cutList([line({ qty: 12 })], mats);
    const doc = await buildCutPlanPdf('QA_TEST_ kitchen', list);
    // Text colour is the fill colour in a PDF: every piece must be filled white, not black.
    let fill = '';
    const fills: string[] = [];
    for (const l of doc.output().split('\n')) {
      if (/ (g|rg)$/.test(l)) fill = l;
      else if (/ re$/.test(l)) fills.push(fill);
    }
    expect(fills.length).toBeGreaterThan(20);
    expect(fills.filter((x) => /^0?\.0\d* g$|^0\.? g$/.test(x))).toEqual([]);
    expect(doc.getNumberOfPages()).toBe(list.sheets.reduce((s, x) => s + x.layouts.length, 0) + 1);
  });
});

describe('purchase list', () => {
  const sofa = { id: 's', name: 'Sofa', brand: 'QA_TEST_ brand', pricing_method: 'fixed' as const, unit: 'nos', rate: 100, gst_percent: 18, width_mm: 2100, height_mm: 850, depth_mm: 900, option_groups: [{ key: 'u', label: 'Upholstery', required: true, choices: [{ key: 'a', label: 'Fabric', price_delta: 0 }, { key: 'b', label: 'Leather', price_delta: 9 }] }] };
  const get = (rows: PricingRoomItem[], settings = {}) => purchaseList(rows, mats, priceDesign(rows, mats, settings).hardware, settings);
  it('lists sheets, edge band with wastage, hardware and ready-made items', () => {
    const { rows, missing } = get([line(), line({ id: '2', room: 'Living', catalogItem: sofa, qty: 1, options: { u: 'a' } }), line({ id: '3', room: 'Bedroom', catalogItem: sofa, qty: 2, options: { u: 'a' } }), line({ id: '4', room: 'Bedroom', catalogItem: sofa, qty: 1, options: { u: 'b' } })], { wastagePercent: 10 });
    expect(missing).toEqual([]);
    expect(rows.map((r) => [r.group, r.name, r.qty, r.unit])).toEqual([['Boards and finishes', 'Ply 18', 3, 'sheets'], ['Edge band', 'Edge 2 mm', 16, 'metres'], ['Hardware', 'Hinge', 8, 'nos'], ['Ready-made items', 'Sofa', 3, 'nos'], ['Ready-made items', 'Sofa', 1, 'nos']]);
    expect(rows[3]).toMatchObject({ details: '2100 × 850 × 900 mm · QA_TEST_ brand · Upholstery: Fabric', rooms: 'Living, Bedroom' });
  });
  it('adds up raw materials and leaves services out', () => {
    const raw = { ...sofa, id: 'r', name: 'Panelling', pricing_method: 'raw' as const, width_mm: 3048, height_mm: 3048, raw_materials: [{ name: 'Glue', qty: 0.5, rate: 1 }, { name: 'Veneer', qty: 1, rate: 1, per: 'sqft' as const }] };
    const { rows } = get([line({ catalogItem: raw, qty: 3 }), line({ id: '2', catalogItem: { ...sofa, item_type: 'service' } as typeof sofa })]);
    expect(rows.map((r) => [r.name, r.qty, r.unit])).toEqual([['Glue', 1.5, 'nos'], ['Veneer', 300, 'sq ft']]);
  });
  it('buys a fixed-price cabinet ready-made until its board pieces are known', () => {
    const fixed = { ...base, pricing_method: 'fixed' as const, hardware: [], construction: {} };
    expect(get([line({ catalogItem: fixed })]).rows.map((r) => r.group)).toEqual(['Ready-made items']);
    expect(get([line({ catalogItem: { ...fixed, construction: { shutters: 2 } }, materials: {} })])).toMatchObject({ rows: [], missing: ['Base cabinet'] });
  });
});

describe('site size check', () => {
  const item = { id: 'w', name: 'Wardrobe', qty: 1, width_mm: 2400, height_mm: 2700, depth_mm: 600, cabinet: true };
  it('says nothing without sizes, or when everything fits', () => {
    expect(roomFit({ length_mm: null, width_mm: null, height_mm: null }, [item])).toEqual({ items: new Map(), room: [] });
    expect(roomFit({ length_mm: 2400, width_mm: 3000, height_mm: 2700 }, [item]).items.size).toBe(0);
  });
  it('finds items too tall or too long, turning them first', () => {
    expect(roomFit({ length_mm: 3000, width_mm: 3000, height_mm: 2650 }, [item]).items.get('w')).toEqual(['50 mm taller than the room (2,650 mm)']);
    expect(roomFit({ length_mm: 2300, width_mm: 2300, height_mm: null }, [item]).items.get('w')).toHaveLength(1);
    expect(roomFit({ length_mm: 700, width_mm: 2500, height_mm: null }, [item]).items.size).toBe(0);
  });
  it('adds up tall cabinets against the walls', () => {
    expect(roomFit({ length_mm: 3000, width_mm: 3000, height_mm: 2800 }, [{ ...item, qty: 5 }]).room).toEqual([]);
    expect(roomFit({ length_mm: 3000, width_mm: 3000, height_mm: 2800 }, [{ ...item, qty: 6 }]).room).toHaveLength(1);
    expect(roomFit({ length_mm: 3000, width_mm: 3000, height_mm: 2800 }, [{ ...item, height_mm: 720, qty: 9 }]).room).toEqual([]);
  });
});
