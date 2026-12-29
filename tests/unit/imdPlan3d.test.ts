import fs from 'fs';
import { describe, expect, it } from 'vitest';
import { decodeDxf, parseDxf, type DxfDrawing, type Path } from '../../lib/imd/dxf';
import type { PlanPiece } from '../../lib/imd/plan';
import { priceDesign } from '../../lib/imd/pricing';
import { backwards, findWalls, furniture, lookOf, roomLabels, shows, lineFinder, lookText } from '../../lib/imd/plan3d';

const rect = (x: number, y: number, w: number, h: number): Path => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const plan = (closed: Path[], open: Path[] = [], layer = 'A-WALL', texts: DxfDrawing['texts'] = []): DxfDrawing => ({
  units: 4, paths: [...closed, ...open], layers: [...closed, ...open].map(() => layer), closed, objects: [], texts, bounds: { minX: 0, minY: 0, maxX: 9000, maxY: 9000 }, skipped: {}, truncated: false
});

describe('walls for the 3D view', () => {
  it('fills the wall between the building outline and its rooms, with a column in a room', () => {
    const w = findWalls(plan([rect(0, 0, 9000, 5000), rect(200, 200, 4000, 4600), rect(4400, 200, 4400, 4600), rect(1000, 1000, 300, 300)]), 1);
    expect(w.lines).toHaveLength(0);
    expect(w.solids.map((s) => s.holes.length)).toEqual([2, 0]);
  });
  it('never fills a room: a lone outline becomes thin walls all the way round', () => {
    const w = findWalls(plan([rect(0, 0, 4000, 3000)]), 1);
    expect(w.solids).toHaveLength(0);
    expect(w.lines[0]).toHaveLength(5);
  });
  it('fills a wall drawn as its own strip, in any unit, and keeps open lines', () => {
    const w = findWalls(plan([rect(0, 0, 4, 0.2)], [[[0, 0], [5, 0]]]), 1000);
    expect([w.solids.length, w.lines.length]).toEqual([1, 1]);
  });
  it('without a wall layer, uses the outlines around room names', () => {
    const room = [{ text: 'BEDROOM', x: 1000, y: 1000 }];
    expect(findWalls(plan([rect(0, 0, 4000, 3000), rect(6000, 0, 2000, 2000)], [], '0', room), 1).lines).toHaveLength(1);
    expect(findWalls(plan([], [], '0'), 1)).toEqual({ solids: [], lines: [] });
  });
  it('the sample plan: one building with its rooms open, and named rooms', () => {
    const d = parseDxf(decodeDxf(fs.readFileSync('public/samples/interior-2bhk-sample.dxf')));
    expect(d.layers).toHaveLength(d.paths.length);
    const w = findWalls(d, 1);
    expect(w.solids).toHaveLength(1);
    expect(w.solids[0].holes.length).toBeGreaterThanOrEqual(6);
    expect(roomLabels(d, 1, { Dining: 'Family dining' }).map((r) => r.name)).toContain('Family dining');
  });
});

describe('which way a block from the file faces', () => {
  const w = findWalls(plan([rect(0, 0, 4000, 3000)]), 1);
  const at = (over: Partial<PlanPiece>) => backwards({ name: 'TV unit', block: '', own: false, x: 2000, y: 2700, rot: 0, w: 1500, d: 400, ...over } as PlanPiece, w, 1);
  it('turns a piece round only when it faces the wall it stands against', () => {
    expect([at({}), at({ y: 300 }), at({ y: 300, rot: 180 }), at({ x: 3700, y: 1500, rot: 90 }), at({ x: 3700, y: 1500, rot: 270 })]).toEqual([false, true, false, true, false]);
  });
  it('leaves chairs, pieces in the middle, and pieces placed in the editor', () => {
    expect([at({ y: 300, name: 'Dining chair' }), at({ y: 1500 }), at({ y: 300, own: true })]).toEqual([false, false, false]);
  });
});

describe('furniture for the 3D view', () => {
  const names = ['Dining chair', '3-seater sofa', 'Armchair', 'Queen bed', 'Single bed', 'Dining table', 'Coffee table', 'Office desk', 'Dresser with mirror', 'Bedside table', 'TV unit', 'Crockery unit', 'Kitchen sink', 'Counter', 'Wardrobe', 'Storage cabinet', 'BLOCK_17'];
  it('stays inside its footprint and reaches its height', () => {
    for (const name of names) for (const [w, d] of [[1500, 700], [450, 500]]) {
      const parts = furniture(name, w, d, 900);
      for (const p of parts) {
        expect(Math.abs(p.x) + p.w / 2, name).toBeLessThanOrEqual(w / 2 + 1);
        expect(Math.abs(p.y) + p.d / 2, name).toBeLessThanOrEqual(d / 2 + 12);
        expect(p.z, name).toBeGreaterThanOrEqual(0);
      }
      if (!/^TV/.test(name)) expect(Math.max(...parts.map((p) => p.z + p.h)), name).toBeCloseTo(name === 'Kitchen sink' ? 904 : 900, 0);
    }
  });
  it('uses a usual height when the catalogue has none, and hangs wall units', () => {
    const top = (n: string) => Math.max(...furniture(n, 900, 500).map((p) => p.z + p.h));
    expect([top('Wardrobe'), top('Coffee table'), top('Dining table')]).toEqual([2100, 420, 750]);
    expect(Math.min(...furniture('Wall cabinet', 900, 350, 700).map((p) => p.z))).toBeGreaterThan(1400);
  });
});

describe('finishes in the 3D view', () => {
  it('colours the part the option is about, a named colour before the material', () => {
    expect(lookOf('Large · Upholstery: Best: Genuine leather · Handle: Profile')).toEqual({ soft: 0x6e4330 });
    expect(lookOf('Upholstery: Premium fabric, navy blue')).toEqual({ soft: 0x2c3e5d });
    expect(lookOf('Shutter finish: Better: High-gloss acrylic · Finish: Best: Solid teak')).toEqual({ front: 0xf2f3f5, shine: true, body: 0x9a6335 });
    expect(lookOf('')).toEqual({});
  });
  it('colours a panel item from its boards, unless an option says otherwise', () => {
    const board = { id: 'b', name: 'BWP plywood 18 mm', kind: 'board' as const, rate: 100, rate_unit: 'sqft' as const };
    const laminate = { id: 'l', name: 'Laminate 1 mm', color: 'Walnut', kind: 'laminate' as const, rate: 50, rate_unit: 'sqft' as const };
    const base = { id: 'c', name: 'Base cabinet', pricing_method: 'panel' as const, unit: 'nos', rate: 0, gst_percent: 18, width_mm: 600, height_mm: 720, depth_mm: 560, construction: { shutters: 1 } };
    const [l] = priceDesign([{ id: '1', room: 'Kitchen', catalogItem: base, qty: 1, materials: { carcass: 'b', shutter: 'b', finish: 'l' } }], [board, laminate]).lines;
    expect(l).toMatchObject({ spec: '', look: 'Shutter: Laminate 1 mm Walnut · Body: BWP plywood 18 mm' });
    expect(lookOf(lookText(l))).toEqual({ front: 0x5f4332 });
    expect(lookOf(lookText({ ...l, spec: 'Shutter finish: White' }))).toEqual({ front: 0xf7f7f5 });
    expect(lookText({ spec: '' })).toBe('');
  });
  it('gives each of the sample finish levels its own colour', () => {
    for (const [label, ...levels] of [['Upholstery', 'Standard fabric', 'Premium stain-resistant fabric', 'Genuine leather'], ['Finish', 'Laminate', 'Natural veneer', 'Solid teak'], ['Shutter finish', 'Matt laminate', 'High-gloss acrylic', 'PU painted']])
      expect(new Set(levels.map((l) => JSON.stringify(lookOf(`${label}: ${l}`)))).size, label).toBe(3);
  });
  const piece = (room: string, name = 'Sofa', over = {}) => ({ id: 'x', room, name, moduleId: 'm', state: 'accepted', ...over }) as PlanPiece;
  const line = (room: string, qty: number, spec = '', name = 'Sofa') => ({ room, name, qty, spec, taxable: 0 });
  it('takes the finish from the line in the same room, else from the same item elsewhere', () => {
    const of = lineFinder([line('Living', 1, 'A'), line('Hall', 1, 'B')]);
    expect([of(piece('hall ')), of(piece('Study')), of(piece('Hall', 'Bed'))].map((x) => x && [x.line.spec, x.own])).toEqual([['B', true], ['A', false], undefined]);
  });
  it('shows a version only when it charges for everything on the drawing', () => {
    expect(shows([line('Living', 2)], [piece('Living'), piece('Living', 'Bed', { state: 'declined' })])).toBe(true);
    expect(shows([line('Living', 1)], [piece('Living'), piece('Living')])).toBe(false);
    expect(shows([line('Living', 1)], [])).toBe(false);
  });
});
