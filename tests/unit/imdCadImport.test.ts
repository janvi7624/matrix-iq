import fs from 'fs';
import { describe, expect, it } from 'vitest';
import { DxfError, decodeDxf, guessUnit, mmPerUnit, parseDxf, plainText } from '../../lib/imd/dxf';
import { NO_ROOM, SIZE_ONLY, blockLabel, groupObjects, matchModule, repeatedPlan, roomName, sizeMatch, tokens, type CadModule } from '../../lib/imd/cadMatch';
import { emptyRooms, firstPlan, roomLabels } from '../../lib/imd/plan3d';
import type { PlanPiece } from '../../lib/imd/plan';
import { MAX_CAD_GROUPS, cadMatchBlocks, cleanCadGroups, sanitizeCadMatch } from '../../lib/imd/cadMatchAi';
import seed from '../../db/seeders/20261228110000-arcedior-interior-modules.js';

const { ITEMS, FAMILIES } = seed as unknown as { ITEMS: [string, string, string, string, number, number, number, number, string, string][]; FAMILIES: [string, string][] };
const modules: CadModule[] = [
  ...ITEMS.map(([code, family, name, , , w, , d, , block]) => ({ id: code, code, name, category: FAMILIES.find((f) => f[1] === family)![0], cad_block_name: block, width_mm: w, depth_mm: d })),
  { id: 'TV-2400', code: 'TV-2400', name: 'TV unit 2400 mm with fluted back panel', category: 'Living', cad_block_name: '', width_mm: 2400, depth_mm: 400 },
  { id: 'BD-KNG', code: 'BD-KNG', name: 'King bed with hydraulic storage', category: 'Bedroom', cad_block_name: '', width_mm: 1950, depth_mm: 2150 },
  { id: 'WH-3D', code: 'WH-3D', name: 'Hinged wardrobe 3-door', category: 'Wardrobes', cad_block_name: '', width_mm: 1500, depth_mm: 600 }
];

const dxf = (entities: (string | number)[], blocks: (string | number)[] = [], header: (string | number)[] = [], tables: (string | number)[] = []) =>
  [0, 'SECTION', 2, 'HEADER', ...header, 0, 'ENDSEC', 0, 'SECTION', 2, 'TABLES', ...tables, 0, 'ENDSEC', 0, 'SECTION', 2, 'BLOCKS', ...blocks, 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES', ...entities, 0, 'ENDSEC', 0, 'EOF'].join('\n');
const box = (w: number, h: number) => [0, 'LWPOLYLINE', 8, '0', 90, 4, 70, 1, 10, 0, 20, 0, 10, w, 20, 0, 10, w, 20, h, 10, 0, 20, h];
const block = (name: string, body: (string | number)[]) => [0, 'BLOCK', 8, '0', 2, name, 10, 0, 20, 0, ...body, 0, 'ENDBLK'];
const insert = (name: string, x: number, y: number, extra: (string | number)[] = []) => [0, 'INSERT', 8, 'F', 2, name, 10, x, 20, y, ...extra];

describe('reading a DXF', () => {
  it('measures a block along its own axes whatever its rotation and scale', () => {
    const d = parseDxf(dxf(insert('T', 1000, 1000, [41, 2, 42, 1, 50, 90]), block('T', box(900, 600))));
    const [o] = d.objects;
    expect([Math.round(o.w), Math.round(o.d), Math.round(o.rotation)]).toEqual([1800, 600, 90]);
    expect([Math.round(o.x), Math.round(o.y)]).toEqual([700, 1900]);
  });
  it('places a mirrored block where it is drawn', () => {
    const [o] = parseDxf(dxf(insert('T', -1000, 0, [230, -1]), block('T', box(900, 600)))).objects;
    expect(Math.round(o.x)).toBe(550);
  });
  it('counts every copy of a block grid', () => {
    expect(parseDxf(dxf(insert('C', 0, 0, [70, 3, 71, 2, 44, 700, 45, 900]), block('C', box(450, 500)))).objects).toHaveLength(6);
  });
  it('gives a dynamic block the name the designer picked', () => {
    const tables = [0, 'BLOCK_RECORD', 5, '1A', 2, 'SOFA_3S', 0, 'BLOCK_RECORD', 5, '2B', 2, '*U7', 1001, 'AcDbBlockRepBTag', 1070, 1, 1005, '1A'];
    expect(parseDxf(dxf(insert('*U7', 0, 0), block('*U7', box(2100, 900)), [], tables)).objects[0].block).toBe('SOFA_3S');
  });
  it('opens a whole floor saved as one block, but keeps a table drawn with its chairs whole', () => {
    const blocks = [...block('C', box(450, 500)), ...block('FLOOR', [...box(9000, 8000), ...insert('C', 100, 100), ...insert('C', 900, 100)]), ...block('SET', [...box(1800, 900), ...insert('C', 100, 950)])];
    expect(parseDxf(dxf(insert('FLOOR', 0, 0), blocks)).objects.map((o) => o.block)).toEqual(['C', 'C']);
    expect(parseDxf(dxf([...insert('SET', 0, 0), ...box(9000, 9000)], blocks)).objects.map((o) => o.block)).toEqual(['SET']);
  });
  it('leaves out hidden layers and paper space', () => {
    const tables = [0, 'LAYER', 2, 'OFF', 70, 0, 62, -7, 0, 'LAYER', 2, 'FROZEN', 70, 1, 62, 7];
    const e = [...box(1000, 1000), 0, 'INSERT', 8, 'OFF', 2, 'C', 10, 0, 20, 0, 0, 'INSERT', 8, 'FROZEN', 2, 'C', 10, 0, 20, 0, 0, 'INSERT', 8, 'F', 67, 1, 2, 'C', 10, 0, 20, 0];
    expect(parseDxf(dxf(e, block('C', box(450, 500)), [], tables)).objects).toHaveLength(0);
  });
  it('reads old-style polylines and arcs in polylines', () => {
    const old = [0, 'POLYLINE', 8, '0', 70, 1, 10, 0, 20, 0, 0, 'VERTEX', 8, '0', 10, 5, 20, 5, 0, 'VERTEX', 8, '0', 10, 9, 20, 5, 0, 'VERTEX', 8, '0', 10, 9, 20, 9, 0, 'SEQEND'];
    const d = parseDxf(dxf(old));
    expect(d.bounds).toMatchObject({ minX: 5, minY: 5, maxX: 9, maxY: 9 });
    expect(d.closed).toHaveLength(1);
    const half = parseDxf(dxf([0, 'LWPOLYLINE', 8, '0', 70, 0, 10, 0, 20, 0, 42, 1, 10, 10, 20, 0]));
    expect(half.bounds.minY).toBeCloseTo(-5, 1);
  });
  it('uses the stated unit, or guesses it from the size of the plan', () => {
    expect(guessUnit(parseDxf(dxf(box(400, 300), [], [9, '$INSUNITS', 70, 1])))).toEqual({ unit: 'in', stated: true });
    for (const [w, unit] of [[11000, 'mm'], [430, 'in'], [11, 'm']] as const) expect(guessUnit(parseDxf(dxf(box(w, w))))).toEqual({ unit, stated: false });
  });
  it('explains the files people upload by mistake', () => {
    const bytes = (s: string) => new TextEncoder().encode(s);
    expect(() => decodeDxf(bytes('AC1032 binary'))).toThrow(/DWG/);
    expect(() => decodeDxf(bytes('AutoCAD Binary DXF\r\n'))).toThrow(/ASCII/);
    expect(() => decodeDxf(bytes('%PDF-1.7'))).toThrow(/PDF/);
    expect(() => parseDxf('hello\nworld')).toThrow(DxfError);
    expect(() => parseDxf(dxf([]))).toThrow(/empty/);
    expect(decodeDxf(new Uint8Array([0x43, 0x61, 0x66, 0xe9]))).toBe('Café');
  });
  it('shows text without its formatting codes', () => {
    expect(plainText('{\\fArial|b0;LIVING\\PROOM}')).toBe('LIVING ROOM');
    expect(plainText('\\U+0041 %%c20')).toBe('A Ø20');
  });
});

describe('matching blocks to modules', () => {
  const m = (name: string, w: number, d: number, room = '') => matchModule(name, w, d, room, modules);
  it('takes the catalogue\'s own CAD name first', () => {
    expect(m('sofa-3s', 2100, 900)).toMatchObject({ moduleId: 'SF-3S', level: 'good' });
    expect(m('SOFA_3S', 900, 400)).toMatchObject({ moduleId: 'SF-3S', level: 'check' });
  });
  it('understands drafters\' abbreviations', () => {
    expect(m('ALMIRAH_4D', 2000, 600)).toMatchObject({ moduleId: 'WH-4D' });
    expect(m('NIGHTSTAND', 450, 400)).toMatchObject({ moduleId: 'BS-450' });
    expect(m('CENTRE_TBL', 1100, 600)).toMatchObject({ moduleId: 'CT-1100' });
    expect(m('CHR-01', 450, 500, 'Dining')).toMatchObject({ moduleId: 'DC-01' });
  });
  it('never suggests another kind of furniture, and says nothing for a meaningless name', () => {
    expect(m('BLOCK_17', 1200, 600)).toEqual({ moduleId: null, level: 'none', reason: '' });
    expect(m('A$C2F41', 1200, 600).moduleId).toBeNull();
    const chair = m('CHAIR', 1800, 900).moduleId;
    expect(modules.find((x) => x.id === chair)?.name).toMatch(/chair/i);
  });
  it('compares footprints either way round', () => {
    expect(sizeMatch(900, 1800, { width_mm: 1800, depth_mm: 900 })).toBe(1);
    expect(sizeMatch(900, 1800, { width_mm: null, depth_mm: 900 })).toBeNull();
    expect(tokens('DINING_TABLE_6S')).toEqual(['dining', 'table', '6']);
  });
  it('cleans room names', () => {
    expect(roomName('LIVING ROOM 16\'0" x 12\'0"')).toBe('Living Room');
    expect(roomName('BEDROOM 2')).toBe('Bedroom 2');
  });
});

describe('doors without a door name', () => {
  // A 900 mm quarter circle around the hinge at 0,0.
  const swing = [0, 'ARC', 8, '0', 10, 0, 20, 0, 40, 900, 50, 0, 51, 90];
  const line = (x: number, y: number) => [0, 'LINE', 8, '0', 10, 0, 20, 0, 11, x, 21, y];
  const read = (name: string, body: (string | number)[], extra: (string | number)[] = []) =>
    groupObjects(parseDxf(dxf([...box(9000, 9000), ...insert(name, 3000, 3000, extra)], block(name, body))), 1, modules);
  it('leaves out a swing door however it is turned or mirrored', () => {
    for (const extra of [[], [50, 37], [41, -1]]) expect(read('*U2', [...swing, ...line(0, 900)], extra)).toMatchObject({ groups: [], leftOut: 1 });
  });
  it('knows a door drawn as one polyline, and a double door', () => {
    const bulge = Math.tan(Math.PI / 8);
    expect(read('xyz', [0, 'LWPOLYLINE', 8, '0', 70, 0, 10, 0, 20, 0, 10, 0, 20, 900, 42, -bulge, 10, 900, 20, 0]).leftOut).toBe(1);
    const other = [0, 'ARC', 8, '0', 10, 1800, 20, 0, 40, 900, 50, 90, 51, 180, 0, 'LINE', 8, '0', 10, 1800, 20, 0, 11, 1800, 21, 900];
    expect(read('xyz', [...swing, ...line(0, 900), ...other]).leftOut).toBe(1);
  });
  it('keeps furniture with round parts', () => {
    expect(read('xyz', [...swing, ...line(0, 900), ...line(900, 0)]).groups).toHaveLength(1);
    expect(read('CORNER TABLE', [...swing, ...line(0, 900)]).groups).toHaveLength(1);
    expect(read('xyz', [0, 'CIRCLE', 8, '0', 10, 0, 20, 0, 40, 600]).groups).toHaveLength(1);
    expect(read('xyz', [...box(2000, 1600), 0, 'ARC', 8, '0', 10, 0, 20, 0, 40, 500, 50, 0, 51, 90]).groups).toHaveLength(1);
  });
  it('does not show the name AutoCAD makes up', () => {
    expect([blockLabel('*U2'), blockLabel('nmhjk'), blockLabel('')]).toEqual(['Unnamed block', 'nmhjk', '']);
  });
});

describe('drawings that say little', () => {
  const text = (t: string, x: number, y: number) => [0, 'TEXT', 8, '0', 10, x, 20, y, 40, 200, 1, t];
  const one = (name: string, w: number, h: number, room: string) => groupObjects(parseDxf(dxf([...text(room, 0, 0), ...insert(name, 0, 0)], block(name, box(w, h)))), 1, modules).groups[0];
  it('suggests by size and room when the name means nothing, always to be checked', () => {
    expect(one('jvujasdy', 1553, 2185, 'Bedroom')).toMatchObject({ moduleId: 'BD-QUN', level: 'check', reason: SIZE_ONLY });
    expect(one('jvujasdy', 1553, 2185, 'WC').moduleId).toBeNull();
    expect(one('jvujasdy', 3000, 2185, 'Bedroom').moduleId).toBeNull();
    expect(one('Persian rug', 1553, 2185, 'Bedroom').moduleId).toBeNull();
  });
  const flat = (dx: number, dy = 0) => [['Living', 0, 0], ['Bedroom', 5000, 0], ['Bedroom', 5000, 4000], ['Kitchen', 0, 4000]].flatMap(([t, x, y]) => text(String(t), Number(x) + dx, Number(y) + dy));
  const read = (e: (string | number)[]) => repeatedPlan(parseDxf(dxf([...e, ...box(100, 100)])), 1);
  it('knows the second copy of a plan on the same sheet', () => {
    const beside = read([...flat(20000), ...flat(0)])!;
    expect([beside({ x: 100, y: 100 }), beside({ x: 20100, y: 100 })]).toEqual([false, true]);
    const below = read([...flat(0), ...flat(0, -20000)])!;
    expect([below({ x: 0, y: 0 }), below({ x: 0, y: -20000 })]).toEqual([false, true]);
    const three = read([...flat(0), ...flat(20000), ...flat(40000)])!;
    expect([0, 20000, 40000].map((x) => three({ x, y: 0 }))).toEqual([false, true, true]);
  });
  it('splits the copies in the empty strip between them, and keeps the first with its own room names', () => {
    // The wide terrace of the first plan is nearer to the names of the second.
    const at = (x: number, w: number) => [0, 'LINE', 8, 'WALL', 10, x, 20, 0, 11, x + w, 21, 0];
    const d = parseDxf(dxf([...flat(20000), ...flat(0), ...at(-1000, 17000), ...at(19000, 17000), ...at(-3000, 42000)]));
    const isRepeat = repeatedPlan(d, 1)!;
    expect([15900, 19100].map((x) => isRepeat({ x, y: 0 }))).toEqual([false, true]);
    const one = firstPlan(d, 1, isRepeat);
    expect(one.paths).toHaveLength(1);
    expect(one.layers).toEqual(['WALL']);
    expect(one.bounds).toMatchObject({ minX: -1000, maxX: 16000 });
    expect(roomLabels(one, 1, {}).map((r) => r.name)).toEqual(['Living 2', 'Bedroom 3', 'Bedroom 4', 'Kitchen 2']);
  });
  it('names the rooms nothing was found in, once and not for the repeat', () => {
    const d = parseDxf(dxf([...flat(0), ...flat(20000), ...text('WC', 2000, 2000), ...text('WC', 22000, 2000), ...box(100, 100)]));
    const at = (room: string, state = 'open') => ({ room, state }) as PlanPiece;
    const isRepeat = repeatedPlan(d, 1);
    expect(emptyRooms(d, 1, {}, [at('Bedroom')], isRepeat)).toEqual(['Living', 'Bedroom 2', 'Kitchen']);
    expect(emptyRooms(d, 1, { Living: 'Hall' }, [at('Hall'), at('Bedroom'), at('Bedroom 2', 'removed'), at('Kitchen')], isRepeat)).toEqual(['Bedroom 2']);
  });
  it('finds no copy in a plan drawn once, or in two different ones', () => {
    expect(read(flat(0))).toBeNull();
    expect(read([...flat(0), ...text('Living', 20000, 0), ...text('Bedroom', 23000, 900), ...text('Kitchen', 21000, 7000), ...text('Study', 26000, 0)])).toBeNull();
  });
});

describe('the sample drawing', () => {
  const d = parseDxf(decodeDxf(new Uint8Array(fs.readFileSync('public/samples/interior-2bhk-sample.dxf'))));
  const { groups, rooms, leftOut } = groupObjects(d, mmPerUnit(guessUnit(d).unit), modules);
  it('finds the rooms with their sizes', () => {
    expect(rooms.map((r) => r.name)).toEqual(['Living Room', 'Dining', 'Kitchen', 'Master Bedroom', 'Bedroom 2', 'Toilet']);
    expect(rooms[0]).toMatchObject({ type: 'living', length_mm: 4800, width_mm: 3600 });
  });
  it('puts each piece in its room with the right module and quantity', () => {
    const got = Object.fromEntries(groups.map((g) => [`${g.room}/${g.block}`, [g.qty, g.moduleId, g.level]]));
    expect(got).toMatchObject({
      'Living Room/SOFA_3S': [1, 'SF-3S', 'good'], 'Living Room/ARMCHAIR': [2, 'AR-01', 'good'], 'Living Room/CENTRE_TBL': [1, 'CT-1100', 'good'],
      'Living Room/TV UNIT 8FT': [1, 'TV-2400', 'good'], 'Dining/DINING_TABLE_6S': [1, 'DT-6S', 'good'], 'Dining/CHAIR_01': [6, 'DC-01', 'good'],
      'Master Bedroom/KING_BED': [1, 'BD-KNG', 'good'], 'Master Bedroom/NIGHTSTAND': [2, 'BS-450', 'good'], 'Master Bedroom/ALMIRAH_4D': [1, 'WH-4D', 'good'],
      'Bedroom 2/BED-DBL': [1, 'BD-QUN', 'good'], 'Bedroom 2/WARDROBE_3D': [1, 'WH-3D', 'good'], 'Bedroom 2/BLOCK_17': [1, 'SY-1200', 'check'], 'Toilet/BASIN': [1, null, 'none']
    });
    expect(groups.some((g) => g.room === NO_ROOM)).toBe(false);
    expect(leftOut).toBe(4);
  });
});

describe('asking the AI', () => {
  const groups = cleanCadGroups([{ id: 'g1', block: 'BLOCK_17', layer: 'F', width_mm: 1200, depth_mm: 600, qty: 1, room: 'Mr Shah Bedroom' }, { id: 'x', block: 'a' }, null]);
  it('sends names and sizes only, with the drawing\'s text marked as untrusted', () => {
    expect(groups).toEqual([{ id: 'g1', block: 'BLOCK_17', layer: 'F', width_mm: 1200, depth_mm: 600, qty: 1 }]);
    const [list, drawn] = cadMatchBlocks(groups, modules);
    expect(drawn.untrusted).toBe(true);
    expect(list.content + drawn.content).not.toContain('Shah');
    expect(cleanCadGroups(Array.from({ length: 500 }, (_, i) => ({ id: `g${i}`, block: 'x' })))).toHaveLength(MAX_CAD_GROUPS);
  });
  it('drops modules and blocks the AI made up', () => {
    const clean = sanitizeCadMatch(groups, modules);
    expect(clean({ matches: [{ id: 'g1', module: 'M1', confidence: 900 }, { id: 'g1', module: 'M2' }, { id: 'g99', module: 'M1' }] })).toEqual({ matches: [{ id: 'g1', moduleId: modules[0].id, confidence: 100 }] });
    expect(clean({ matches: [{ id: 'g1', module: 'M999', confidence: 90 }] })).toEqual({ matches: [{ id: 'g1', moduleId: null, confidence: 90 }] });
    expect(clean('no')).toBeNull();
  });
});
