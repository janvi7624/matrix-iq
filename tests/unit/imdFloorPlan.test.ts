import fs from 'fs';
import { gzipSync } from 'zlib';
import { describe, expect, it, vi } from 'vitest';
import { groupObjects, roomFinder } from '../../lib/imd/cadMatch';
import { decodeDxf, parseDxf } from '../../lib/imd/dxf';
import { applyPlan, cleanPlan, copyPiece, isOriginal, newPiece, piecesFrom, planMismatch, renameRoom, rowsOf, symbol, withModule, type PlanPiece } from '../../lib/imd/plan';

vi.mock('../../lib/db', () => ({ sequelize: {} }));
const { isGzippedDxf } = await import('../../lib/imd/drawingStore');

const TABLE = '00000000-0000-4000-8000-000000000001';
const CHAIR = '00000000-0000-4000-8000-000000000002';
const chair = { id: CHAIR, name: 'Dining chair', width_mm: 450, depth_mm: 500 };
const piece = (id: string, over: Partial<PlanPiece> = {}): PlanPiece => ({ id, src: id, block: 'TBL', room: 'Dining', x: 0, y: 0, rot: 0, w: 1800, d: 900, moduleId: TABLE, name: 'Dining table', state: 'accepted', level: 'good', reason: '', own: false, ...over });

interface Line { catalog_item_id: string | null; qty: number; note?: string }
interface Room { name: string; length_mm: number | null; width_mm: number | null; items: Line[] }
const room = (name: string, ...items: Line[]): Room => ({ name, length_mm: null, width_mm: null, items });
const make = { room: (r: { name: string; length_mm: number | null; width_mm: number | null }): Room => ({ ...r, items: [] }), line: (id: string, qty: number): Line | null => ({ catalog_item_id: id, qty }) };
const drawn = [{ name: 'Dining', type: 'dining', length_mm: 4000, width_mm: 3000 }];
const apply = (rooms: Room[], before: PlanPiece[], after: PlanPiece[]) => applyPlan(rooms, before, after, drawn, make);

describe('editing pieces', () => {
  it('changes a table to a chair at the chair\'s own size, drawn as a chair', () => {
    expect(withModule(piece('o1', { state: 'open' }), chair)).toMatchObject({ id: 'o1', moduleId: CHAIR, w: 450, d: 500, own: true, state: 'accepted', rot: 0 });
  });
  it('keeps a long piece along its wall when the module is measured the other way round', () => {
    const wardrobe = { id: CHAIR, name: 'Wardrobe', width_mm: 2100, depth_mm: 600 };
    expect(withModule(piece('o1', { w: 600, d: 2000, rot: 0 }), wardrobe).rot).toBe(90);
    expect(withModule(piece('o1', { w: 2000, d: 600, rot: 0 }), wardrobe).rot).toBe(0);
  });
  it('choosing the suggested module only accepts it: the block stays as drawn', () => {
    expect(withModule(piece('o1', { state: 'open' }), { id: TABLE, name: 'Dining table', width_mm: 1500, depth_mm: 900 })).toMatchObject({ w: 1800, own: false, state: 'accepted' });
  });
  it('sets a copy beside the piece, along the way it is turned, in the drawing\'s unit', () => {
    const c = copyPiece(piece('o1', { rot: 90 }), 'n1', 'm');
    expect([Math.round(c.x * 100) / 100, Math.round(c.y * 100) / 100]).toEqual([0, 1.85]);
    expect([isOriginal(piece('o1')), isOriginal(c)]).toEqual([true, false]);
  });
  it('puts alike pieces in one row, and splits off the one that was changed', () => {
    const list = [piece('o1'), piece('o2'), piece('o3', { room: 'Living' })];
    expect(rowsOf(list, ['Living', 'Dining']).map((r) => r.pieces.map((p) => p.id))).toEqual([['o3'], ['o1', 'o2']]);
    expect(rowsOf([list[0], withModule(list[1], chair)], [])).toHaveLength(2);
  });
  it('has a symbol for any module that stays inside its own size', () => {
    for (const name of ['Dining chair', '3-seater sofa', 'Armchair', 'Queen bed', 'Single bed', 'Dining table', 'Kitchen sink', 'Wardrobe', 'Something else']) {
      const pts = symbol(name, 900, 800).flat();
      expect(pts.length, name).toBeGreaterThan(4);
      expect(pts.every(([x, y]) => Math.abs(x) <= 450.01 && Math.abs(y) <= 400.01), name).toBe(true);
    }
  });
});

describe('carrying the drawing over to the design', () => {
  it('first import: makes the room with its size, one line per module', () => {
    expect(apply([], [], [piece('o1'), newPiece('n1', chair, 0, 0, 'Dining'), newPiece('n2', chair, 0, 0, 'Dining')])).toEqual([
      { name: 'Dining', type: 'dining', length_mm: 4000, width_mm: 3000, items: [{ catalog_item_id: TABLE, qty: 1 }, { catalog_item_id: CHAIR, qty: 2 }] }
    ]);
  });
  it('counts only accepted pieces', () => {
    expect(apply([], [], [piece('o1', { state: 'open' }), piece('o2', { state: 'declined' }), piece('o3', { state: 'removed' }), piece('o4', { moduleId: null })])).toEqual([]);
  });
  it('changes only the difference: hand-made lines and choices are kept', () => {
    const rooms = [room('dining ', { catalog_item_id: TABLE, qty: 1, note: 'teak' }, { catalog_item_id: null, qty: 1 }, { catalog_item_id: CHAIR, qty: 5, note: 'blue' })];
    const before = [piece('o1'), newPiece('n1', chair, 0, 0, 'Dining')];
    const [r] = apply(rooms, before, [withModule(before[0], chair), before[1], newPiece('n2', chair, 0, 0, 'Dining')]);
    expect(r.items).toEqual([{ catalog_item_id: null, qty: 1 }, { catalog_item_id: CHAIR, qty: 7, note: 'blue' }]);
    expect(rooms[0].items).toHaveLength(3);
  });
  it('nothing changed on the drawing: nothing changes in the design', () => {
    const rooms = [room('Dining', { catalog_item_id: TABLE, qty: 3 })];
    expect(apply(rooms, [piece('o1')], [piece('o1', { x: 500, rot: 90 })])).toEqual(rooms);
  });
  it('moves a piece to another room, and never goes below nothing', () => {
    const out = apply([room('Dining', { catalog_item_id: TABLE, qty: 1 }), room('Living')], [piece('o1'), piece('o2')], [piece('o1', { room: 'Living' })]);
    expect(out.map((r) => r.items)).toEqual([[], [{ catalog_item_id: TABLE, qty: 1 }]]);
  });
  it('says where the list has fewer than the drawing', () => {
    expect(planMismatch([room('Dining', { catalog_item_id: TABLE, qty: 1 })], [piece('o1'), piece('o2')])).toEqual(['Dining: Dining table, 2 on the drawing, 1 in the list']);
    expect(planMismatch([room('Dining', { catalog_item_id: TABLE, qty: 4 })], [piece('o1'), piece('o2')])).toEqual([]);
  });
  it('follows a room renamed in the list, twice over', () => {
    const plan = { unit: 'mm' as const, pieces: [piece('o1'), piece('o2', { room: 'Living' })], roomNames: {} };
    const twice = renameRoom(renameRoom(plan, 'Dining', 'Dining area'), 'Dining area', 'Family dining');
    expect(twice.roomNames).toEqual({ Dining: 'Family dining' });
    expect(twice.pieces.map((p) => p.room)).toEqual(['Family dining', 'Living']);
    expect(renameRoom(plan, 'Dining', ' ')).toBe(plan);
  });
});

describe('saving', () => {
  const good = { drawingId: TABLE, unit: 'mm', pieces: [piece('o1')], roomNames: { Dining: 'Family dining' } };
  it('keeps a plan as it is', () => expect(cleanPlan(JSON.parse(JSON.stringify(good)))).toEqual(good));
  it('refuses what the editor could not have made', () => {
    for (const bad of [null, {}, { ...good, drawingId: 'x' }, { ...good, unit: 'mile' }, { ...good, pieces: 'x' }, { ...good, pieces: [null] }, { ...good, pieces: [piece('o1'), piece('o1')] },
      { ...good, pieces: [piece('o1', { x: NaN })] }, { ...good, pieces: [piece('o1', { w: -1 })] }, { ...good, pieces: [piece('<b>')] }, { ...good, pieces: Array.from({ length: 5001 }, (_, i) => piece(`o${i}`)) }]) expect(cleanPlan(bad)).toBeNull();
  });
  it('drops unknown values instead of storing them', () => {
    const p = cleanPlan({ ...good, pieces: [{ ...piece('o1'), state: 'x', moduleId: 'x', src: 'x', extra: 1, name: 'a'.repeat(900) }] })!.pieces[0];
    expect(p).toMatchObject({ state: 'open', moduleId: null, src: null });
    expect(p.name).toHaveLength(200);
    expect(p).not.toHaveProperty('extra');
  });
  it('stores only gzipped DXF files', () => {
    const dxf = fs.readFileSync('public/samples/interior-2bhk-sample.dxf');
    expect(isGzippedDxf(gzipSync(dxf))).toBe(true);
    for (const bad of [dxf, Buffer.alloc(0), gzipSync('hello'), gzipSync(Buffer.alloc(30 * 1024 * 1024))]) expect(isGzippedDxf(bad)).toBe(false);
  });
});

describe('the sample plan', () => {
  const d = parseDxf(decodeDxf(fs.readFileSync('public/samples/interior-2bhk-sample.dxf')));
  it('gives every piece its place, and the room it is in', () => {
    const found = groupObjects(d, 1, []);
    const pieces = piecesFrom(found.groups, d.objects, () => '');
    expect(pieces).toHaveLength(found.groups.reduce((s, g) => s + g.qty, 0));
    const { roomAt } = roomFinder(d, 1);
    expect(pieces.every((p) => roomAt(p) === p.room)).toBe(true);
  });
  // Saved plans point at blocks by these ids: changing them would lose edits.
  it('numbers the blocks in the order of the file', () => {
    expect(d.objects.map((o) => o.id)).toEqual(d.objects.map((_, i) => `o${i}`));
  });
});
