import fs from 'fs';
import { describe, expect, it } from 'vitest';
import { groupObjects } from '../../lib/imd/cadMatch';
import { decodeDxf, parseDxf } from '../../lib/imd/dxf';
import { exportDxf } from '../../lib/imd/dxfExport';
import { copyPiece, newPiece, piecesFrom, withModule, type PlanPiece } from '../../lib/imd/plan';

type Row = string | number;
const bytes = (s: string) => new Uint8Array(Buffer.from(s, 'latin1'));
const box = (w: number, h: number): Row[] => [0, 'LWPOLYLINE', 8, '0', 90, 4, 70, 1, 10, 0, 20, 0, 10, w, 20, 0, 10, w, 20, h, 10, 0, 20, h];
const block = (name: string, ...body: Row[]) => [0, 'BLOCK', 8, '0', 2, name, 10, 100, 20, 50, ...body, 0, 'ENDBLK'];
const insert = (name: string, x: number, y: number, ...extra: Row[]) => [0, 'INSERT', 8, 'F', 2, name, 10, x, 20, y, ...extra];
const sec = (name: string, ...body: Row[]) => [0, 'SECTION', 2, name, ...body, 0, 'ENDSEC'];
const file = (entities: Row[], blocks: Row[], header: Row[] = [], tables: Row[] = []) =>
  bytes([...sec('HEADER', 9, '$INSUNITS', 70, 4, ...header), ...sec('TABLES', ...tables), ...sec('BLOCKS', ...blocks), ...sec('ENTITIES', ...entities), 0, 'EOF'].join('\n'));
const read = (b: Uint8Array) => parseDxf(decodeDxf(b));
const chair = { id: 'c', name: 'Dining chair', width_mm: 450, depth_mm: 500 };

function edit(b: Uint8Array, fn: (p: PlanPiece[]) => PlanPiece[]) {
  const d = read(b);
  const pieces = piecesFrom(groupObjects(d, 1, []).groups, d.objects, () => '').sort((x, y) => Number(x.id.slice(1)) - Number(y.id.slice(1)));
  const out = exportDxf(b, d, { unit: 'mm', pieces: fn(pieces), roomNames: {} });
  return { text: Buffer.from(out).toString('latin1'), out, now: read(out) };
}
const spots = (d: ReturnType<typeof read>) => d.objects.map((o) => [o.block, Math.round(o.x), Math.round(o.y), Math.round(((o.rotation % 360) + 360) % 360), Math.round(o.w), Math.round(o.d)]).sort();
const drawnAt = (o: { paths: [number, number][][] }) => o.paths.flat().map((p) => p.map(Math.round).join()).sort();

describe('downloading the edited DXF', () => {
  const sample = new Uint8Array(fs.readFileSync('public/samples/interior-2bhk-sample.dxf'));

  it('nothing edited: the same file, byte for byte', () => {
    expect(Buffer.compare(edit(sample, (p) => p).out, sample)).toBe(0);
  });
  it('the sample: a table made a chair, a chair added, one moved, one removed', () => {
    const { now } = edit(sample, (all) => {
      const t = all.find((p) => p.block === 'DINING_TABLE_6S')!;
      const [a, b] = all.filter((p) => p.block === 'CHAIR_01');
      return [...all.map((p) => (p === t ? withModule(t, chair) : p === a ? { ...a, x: a.x + 300, rot: 90 } : p === b ? { ...b, state: 'removed' as const } : p)), newPiece('n1', chair, 1000, 1000, '')];
    });
    const was = read(sample);
    const blocks = now.objects.map((o) => o.block);
    expect(now.objects).toHaveLength(was.objects.length);
    expect(blocks).not.toContain('DINING_TABLE_6S');
    expect(blocks.filter((x) => x === 'Dining_chair')).toHaveLength(2);
    expect(blocks.filter((x) => x === 'CHAIR_01')).toHaveLength(5);
    expect(now.objects.find((o) => o.block === 'Dining_chair' && Math.round(o.x) === 1000)).toMatchObject({ y: 1000 });
    expect(now.paths).toEqual(was.paths);
    expect(now.texts).toEqual(was.texts);
    // Importing it again recognises the chair by its name.
    expect(groupObjects(now, 1, [{ ...chair, code: 'DC', category: '', cad_block_name: '' }]).groups.find((g) => g.block === 'Dining_chair')).toMatchObject({ level: 'good', moduleId: 'c' });
  });
  it('moves a turned block with an off-centre base point, and its label with it', () => {
    const b = file([...insert('T', 1000, 2000, 50, 30, 66, 1), 0, 'ATTRIB', 8, 'F', 10, 1000, 20, 2000, 40, 5, 1, 'T-1', 2, 'TAG', 0, 'SEQEND', 8, 'F', ...box(9000, 9000)], block('T', ...box(900, 600)));
    const { text, now } = edit(b, ([p]) => [{ ...p, x: 4000, y: 5000, rot: 120 }]);
    expect(spots(now)).toEqual([['T', 4000, 5000, 120, 900, 600]]);
    // The label sat on the insertion point, and still does.
    const at = [...text.matchAll(/\n10\n(-?[\d.]+)\n20\n(-?[\d.]+)/g)].map((m) => `${m[1]} ${m[2]}`).filter((x) => x !== '0 0');
    expect(at.filter((x, i) => at.indexOf(x) !== i)).toHaveLength(1);
    expect(text).toContain('T-1');
  });
  it('keeps a mirrored block mirrored, moved or copied', () => {
    const shape = [0, 'LINE', 8, '0', 10, 0, 20, 0, 11, 900, 21, 0, 0, 'LINE', 8, '0', 10, 0, 20, 0, 11, 0, 21, 600];
    for (const extra of [[230, -1], [41, -1], [42, -2, 50, 40]] as Row[][]) {
      const b = file([...insert('L', 1000, 0, ...extra), ...box(9000, 9000)], block('L', ...shape));
      const was = read(b).objects[0];
      const moved = edit(b, ([p]) => [{ ...p, x: p.x + 500 }]).now.objects;
      expect(drawnAt(moved[0]), String(extra)).toEqual(drawnAt({ paths: was.paths.map((q) => q.map(([x, y]) => [x + 500, y])) }));
      const { now } = edit(b, ([p]) => [p, { ...copyPiece(p, 'n1', 'mm'), x: p.x, y: p.y + 700 }]);
      expect(now.objects).toHaveLength(2);
      expect(drawnAt(now.objects[1])).toEqual(drawnAt({ paths: was.paths.map((q) => q.map(([x, y]) => [x, y + 700])) }));
    }
  });
  it('edits one piece of a grid, or of a floor saved as one block, and leaves the others where they were', () => {
    const c = block('C', ...box(450, 500));
    const floor = block('FLOOR', ...box(9000, 8000), ...insert('C', 1000, 1000), ...insert('C', 3000, 1000, 50, 90));
    for (const b of [file([...insert('C', 0, 0, 70, 3, 71, 2, 44, 700, 45, 900), ...box(9000, 9000)], c), file(insert('FLOOR', 500, 500, 50, 90), [...c, ...floor]), file([...insert('FLOOR', 0, 0), ...insert('FLOOR', 20000, 0)], [...c, ...floor])]) {
      const was = spots(read(b));
      const removed = edit(b, ([p, ...rest]) => [{ ...p, state: 'removed' }, ...rest]).now;
      expect(removed.objects).toHaveLength(was.length - 1);
      expect(spots(removed).every((s) => was.some((w) => String(w) === String(s)))).toBe(true);
      const moved = spots(edit(b, ([p, ...rest]) => [{ ...p, x: 7000, y: 7000 }, ...rest]).now);
      expect(moved.filter((s) => s[1] === 7000 && s[2] === 7000)).toHaveLength(1);
      expect(moved).toHaveLength(was.length);
    }
  });

  const tables: Row[] = [0, 'TABLE', 2, 'BLOCK_RECORD', 5, '1', 100, 'AcDbSymbolTable', 70, 2, 0, 'BLOCK_RECORD', 5, '1F', 330, '1', 2, '*Model_Space', 0, 'BLOCK_RECORD', 5, 'A0', 330, '1', 2, 'C', 0, 'ENDTAB'];
  const modern = (extra: Row[] = []) => file([0, 'INSERT', 5, 'B0', ...extra, 330, '1F', 100, 'AcDbEntity', 8, 'F', 100, 'AcDbBlockReference', 2, 'C', 10, 0, 20, 0, ...box(9000, 9000)], block('C', ...box(450, 500)), [9, '$ACADVER', 1, 'AC1027', 9, '$HANDSEED', 5, 'B1'], tables);
  it('gives new entities their own handles and owners in a current DXF', () => {
    const { text, now } = edit(modern(), ([p]) => [p, newPiece('n1', chair, 3000, 3000, ''), newPiece('n2', chair, 4000, 3000, '')]);
    expect(now.objects).toHaveLength(3);
    const pairs = text.split('\n').reduce<string[][]>((a, l, i) => { if (i % 2) a[a.length - 1].push(l); else a.push([l]); return a; }, []);
    const handles = pairs.filter(([c]) => c === '5').map(([, v]) => v);
    const seed = handles.shift()!;
    expect(new Set(handles).size).toBe(handles.length);
    expect(Math.max(...handles.map((h) => parseInt(h, 16)))).toBeLessThan(parseInt(seed, 16));
    expect(pairs.filter(([c]) => c === '330').every(([, v]) => handles.includes(v))).toBe(true);
    expect(text.match(/\n0\nBLOCK_RECORD\n5\n/g)).toHaveLength(3);
  });
  it('hides, not deletes, a removed block that other data points at', () => {
    const { text, now } = edit(modern([102, '{ACAD_XDICTIONARY', 360, 'C0', 102, '}']), ([p]) => [{ ...p, state: 'removed' }]);
    expect(now.objects).toHaveLength(0);
    expect(text).toContain('8\nF\n60\n1\n');
    expect(edit(modern(), ([p]) => [{ ...p, state: 'removed' }]).text).not.toContain('INSERT');
  });
  it('keeps text in an old code page, and works without a blocks section', () => {
    const b = bytes([...sec('ENTITIES', ...box(9000, 9000), 0, 'TEXT', 8, '0', 10, 1, 20, 1, 1, 'Caf\u00e9 \u0080'), 0, 'EOF'].join('\r\n'));
    const { text, now } = edit(b, () => [newPiece('n1', { ...chair, name: 'Chaise caf\u00e9 "A"' }, 3000, 3000, '')]);
    expect(text).toContain('Caf\u00e9 \u0080\r\n');
    expect(now.objects.map((o) => [o.block, Math.round(o.w)])).toEqual([['Chaise_cafe_A', 450]]);
  });
  it('writes the module at its size in the drawing\'s own unit', () => {
    const b = file(box(9, 9), []);
    const out = read(exportDxf(b, read(b), { unit: 'm', pieces: [newPiece('n1', chair, 3, 3, '')], roomNames: {} }));
    expect([out.objects[0].w, out.objects[0].d]).toEqual([0.45, 0.5]);
  });
});
