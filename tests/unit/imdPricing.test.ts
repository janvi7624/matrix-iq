import { describe, expect, it } from 'vitest';
import { panelsFor, priceDesign, sqft, type PricingCatalogItem, type PricingMaterial } from '../../lib/imd/pricing';

const board: PricingMaterial = { id: 'ply', name: 'BWP Ply 18mm', kind: 'board', rate: 100, rate_unit: 'sqft', thickness_mm: 18 };
const edge: PricingMaterial = { id: 'eb', name: 'Edge band', kind: 'edge_band', rate: 10, rate_unit: 'rmt' };
const mats = [board, edge];

const cabinet: PricingCatalogItem = {
  id: 'base', name: 'Base cabinet', pricing_method: 'panel', unit: 'unit', rate: 0, gst_percent: 18,
  width_mm: 600, height_mm: 720, depth_mm: 560, max_width_mm: 1200,
  construction: { shutters: 1 }, hardware: [{ name: 'Hinge', qty: 2, rate: 50 }]
};

describe('imd pricing', () => {
  it('converts mm to sq ft', () => {
    expect(sqft(304.8, 304.8)).toBeCloseTo(1, 6);
  });

  it('builds carcass and shutter panels', () => {
    const p = panelsFor(600, 720, 560, { shutters: 2, back: true });
    expect(p.map((x) => x.name)).toEqual(['Side', 'Top / Bottom', 'Back', 'Shutter']);
    expect(p.find((x) => x.name === 'Shutter')!.qty).toBe(2);
  });

  it('prices a panel item with GST per item', () => {
    const boq = priceDesign([{ id: '1', room: 'Kitchen', catalogItem: cabinet, qty: 1, materials: { carcass: 'ply', edge_band: 'eb' } }], mats);
    const l = boq.lines[0];
    expect(l.unit_base).toBeGreaterThan(100);
    expect(l.gst).toBeCloseTo(l.taxable * 0.18, 2);
    expect(boq.totals.grand_total).toBeCloseTo(l.taxable + l.gst, 2);
    expect(boq.hardware[0]).toEqual({ name: 'Hinge', qty: 2, amount: 100 });
  });

  it('applies line then design discount, and GST override', () => {
    const fixed: PricingCatalogItem = { id: 'f', name: 'Sofa', pricing_method: 'fixed', unit: 'unit', rate: 1000, gst_percent: 28 };
    const boq = priceDesign([{ id: '1', room: 'Living', catalogItem: fixed, qty: 2, discount_percent: 10, gst_percent: 12 }], [], { discountPercent: 10 });
    expect(boq.lines[0].gross).toBe(2000);
    expect(boq.lines[0].taxable).toBe(1620);
    expect(boq.lines[0].gst).toBeCloseTo(194.4, 2);
  });

  it('prices per-sqft fixed items from size and honours price-list overrides', () => {
    const wall: PricingCatalogItem = { id: 'w', name: 'Wall panel', pricing_method: 'fixed', unit: 'sqft', rate: 200, gst_percent: 18 };
    const boq = priceDesign([{ id: '1', room: 'Bed', catalogItem: wall, qty: 1, width_mm: 304.8, height_mm: 304.8 }], [], {}, { items: { w: 300 } });
    expect(boq.lines[0].taxable).toBe(300);
  });

  it('warns on size limits and missing catalogue items', () => {
    const boq = priceDesign([
      { id: '1', room: 'Kitchen', catalogItem: cabinet, qty: 1, width_mm: 1500, materials: { carcass: 'ply' } },
      { id: '2', room: 'Kitchen', catalogItem: null, name: 'Gone', qty: 1 }
    ], mats);
    expect(boq.warnings.some((w) => w.includes('above the maximum'))).toBe(true);
    expect(boq.warnings.some((w) => w.includes('no longer in the catalogue'))).toBe(true);
  });

  it('adds installation as a separate GST line', () => {
    const fixed: PricingCatalogItem = { id: 'f', name: 'Table', pricing_method: 'fixed', unit: 'unit', rate: 1000, gst_percent: 18 };
    const boq = priceDesign([{ id: '1', room: 'R', catalogItem: fixed, qty: 1 }], [], { installationPercent: 10 });
    expect(boq.lines.at(-1)!.taxable).toBe(100);
    expect(boq.totals.item_count).toBe(1);
  });
});

describe('imd option groups', () => {
  it('adds per-unit, per-sqft and per-rmt deltas and defaults required groups', () => {
    const item: PricingCatalogItem = {
      id: 'x', name: 'Wardrobe', pricing_method: 'fixed', unit: 'nos', rate: 1000, gst_percent: 18,
      option_groups: [
        { key: 'handle', label: 'Handle', required: true, choices: [{ key: 'profile', label: 'Profile', price_delta: 100 }, { key: 'knob', label: 'Knob', price_delta: 50 }] },
        { key: 'light', label: 'Lighting', choices: [{ key: 'led', label: 'LED', price_delta: 10, per: 'sqft' }] },
        { key: 'loft', label: 'Loft', choices: [{ key: 'yes', label: 'Yes', price_delta: 500, per: 'rmt' }] }
      ]
    };
    const a = priceDesign([{ id: '1', room: 'R', catalogItem: item, qty: 1 }], []);
    expect(a.lines[0].taxable).toBe(1100);
    expect(a.lines[0].warnings[0]).toContain('Handle');
    const b = priceDesign([{ id: '1', room: 'R', catalogItem: item, qty: 1, width_mm: 304.8 * 2, height_mm: 304.8, options: { handle: 'knob', light: 'led', loft: 'yes' } }], []);
    expect(b.lines[0].taxable).toBeCloseTo(1000 + 50 + 20 + 304.8, 1);
    expect(b.lines[0].warnings).toEqual([]);
  });

  it('carries the variant and chosen option labels on the line for PDF / quotation', () => {
    const item: PricingCatalogItem = { id: 'v', name: 'Sofa', variant_label: '3-seater', pricing_method: 'fixed', unit: 'nos', rate: 1000, gst_percent: 18,
      option_groups: [{ key: 'fab', label: 'Fabric', choices: [{ key: 'vel', label: 'Velvet', price_delta: 200 }] }, { key: 'leg', label: 'Legs', choices: [{ key: 'oak', label: 'Oak', price_delta: 0 }] }] };
    const boq = priceDesign([{ id: '1', room: 'R', catalogItem: item, qty: 1, options: { fab: 'vel' } }], []);
    expect(boq.lines[0].spec).toBe('3-seater · Fabric: Velvet');
    expect(priceDesign([{ id: '1', room: 'R', catalogItem: { ...item, variant_label: '', option_groups: [] }, qty: 1 }], []).lines[0].spec).toBe('');
  });
});

describe('imd billed area reconciles with the note', () => {
  it('305 x 610 mm is billed as the displayed 2 sq ft', () => {
    const wall: PricingCatalogItem = { id: 'w', name: 'Wall panel', pricing_method: 'fixed', unit: 'sqft', rate: 200, gst_percent: 18 };
    const boq = priceDesign([{ id: '1', room: 'R', catalogItem: wall, qty: 1, width_mm: 305, height_mm: 610 }], []);
    expect(boq.lines[0].size).toContain('(2 sq ft @ 200/sq ft)');
    expect(boq.lines[0].taxable).toBe(400);
  });
});
