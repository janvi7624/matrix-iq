import { at, mmPerUnit, mul, type DxfDrawing, type DxfObject, type Matrix, type Path } from './dxf';
import { isOriginal, symbol, type PlanEdits, type PlanPiece } from './plan';

// Writes the edited floor plan back as a DXF. The uploaded file is patched, not
// rebuilt: every line that was not edited stays byte for byte, so layers,
// dimensions and texts come out as the architect drew them. Pure.
//
//   moved or turned  → its INSERT gets the new place
//   changed or added → a block with the module's name and size, inserted there
//   removed          → its INSERT is taken out

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(a));
const sameAngle = (a: number, b: number) => { const d = (((a - b) % 360) + 360) % 360; return d < 1e-6 || d > 360 - 1e-6; };
const n = (v: number) => String(+v.toFixed(8));

/** Moves a block from where the file has it to where the piece now is. */
function shift(o: DxfObject, p: PlanPiece): Matrix {
  const a = ((p.rot - o.rotation) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(a), Math.sin(a)];
  return [cos, sin, -sin, cos, p.x - cos * o.x + sin * o.y, p.y - sin * o.x - cos * o.y];
}

// One character per byte, so text in any code page survives untouched.
function toChars(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  return parts.join('');
}

export function exportDxf(file: Uint8Array, d: DxfDrawing, plan: PlanEdits): Uint8Array<ArrayBuffer> {
  const raw = toChars(file);
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw.split(/\r\n|\r|\n/);
  const code = (i: number) => parseInt(lines[i], 10);
  const value = (i: number) => (lines[i + 1] ?? '').trim();
  const mm = mmPerUnit(plan.unit);

  // ---- What the file already has ----
  let section = '';
  let table = '';
  let seedAt = -1;
  let top = BigInt(0);
  let version = '';
  let records = { handle: '', end: -1 };
  let modelSpace = '';
  const ends: Record<string, number> = {};
  const starts: Record<string, number> = {};
  const names = new Set<string>();
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const c = code(i);
    const v = value(i);
    if (c === 0 && v === 'SECTION') { section = value(i + 2); starts[section] = i; }
    else if (c === 0 && v === 'ENDSEC') { ends[section] = i; section = ''; }
    else if (section === 'HEADER' && c === 9 && v === '$HANDSEED') seedAt = i + 2;
    else if (section === 'HEADER' && c === 9 && v === '$ACADVER') version = value(i + 2);
    else if (section === 'TABLES' && c === 0) {
      if (v === 'TABLE') { table = value(i + 2); if (table === 'BLOCK_RECORD') records = { ...records, handle: field(i, 5) }; }
      else if (v === 'ENDTAB') { if (table === 'BLOCK_RECORD') records.end = i; table = ''; }
      else if (v === 'BLOCK_RECORD' && /^\*model_space$/i.test(field(i, 2))) modelSpace = field(i, 5);
    } else if (section === 'BLOCKS' && c === 0 && v === 'BLOCK') names.add(field(i, 2).toUpperCase());
    if ((c === 5 || c === 105) && /^[0-9a-f]{1,16}$/i.test(v)) { const h = BigInt(`0x${v}`); if (h > top) top = h; }
  }
  /** A value of the entity that starts at line `i`. */
  function field(i: number, want: number): string {
    for (let k = i + 2; k + 1 < lines.length && code(k) !== 0; k += 2) if (code(k) === want) return value(k);
    return '';
  }
  // From AutoCAD 2000 on, everything has a handle and an owner.
  const modern = version >= 'AC1012' && !!records.handle && records.end > 0 && !!modelSpace;
  const handle = () => (top += BigInt(1)).toString(16).toUpperCase();

  // ---- What to write ----
  const drop = new Set<number>();
  const hide = new Set<number>();
  /** Line → text to put in front of it. */
  const before = new Map<number, string[]>();
  const add = (line: number, text: string[]) => before.set(line, [...(before.get(line) ?? []), ...text]);
  const replaced = new Map<number, string>();
  const inserts: string[] = [];
  const recordLines: string[] = [];
  const blockLines: string[] = [];

  const common = (owner: string, layer: string, kind: string) => (modern
    ? ['5', handle(), '330', owner, '100', 'AcDbEntity', '8', layer, '100', kind]
    : ['8', layer]);
  function insert(block: string, layer: string, x: number, y: number, rot: number, sx = 1, sy = 1) {
    inserts.push('0', 'INSERT', ...common(modelSpace, layer, 'AcDbBlockReference'), '2', block, '10', n(x), '20', n(y), '30', '0', '41', n(sx), '42', n(sy), '43', '1', '50', n(rot));
  }
  /** A block of the file, put down by its full placement. */
  function insertCopy(o: DxfObject, m: Matrix) {
    const [x, y] = at(m, o.from.base);
    const flipped = m[0] * m[3] - m[1] * m[2] < 0;
    insert(field(o.from.line, 2), field(o.from.line, 8) || '0', x, y, (Math.atan2(m[1], m[0]) * 180) / Math.PI, Math.hypot(m[0], m[1]), (flipped ? -1 : 1) * Math.hypot(m[2], m[3]));
  }

  const made = new Map<string, string>();
  function moduleBlock(p: PlanPiece): string {
    const key = `${p.name}|${p.w}|${p.d}`;
    const done = made.get(key);
    if (done) return done;
    // The module's own name, so the drawing is recognised if it is imported again.
    const base = (p.name || p.block).normalize('NFKD').replace(/[^A-Za-z0-9-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, modern ? 80 : 27) || 'MODULE';
    let name = base;
    for (let i = 2; names.has(name.toUpperCase()); i++) name = `${base}_${i}`;
    names.add(name.toUpperCase());
    made.set(key, name);
    const record = modern ? handle() : '';
    if (modern) recordLines.push('0', 'BLOCK_RECORD', '5', record, '330', records.handle, '100', 'AcDbSymbolTableRecord', '100', 'AcDbBlockTableRecord', '2', name, '340', '0');
    blockLines.push('0', 'BLOCK', ...common(record, '0', 'AcDbBlockBegin'), '2', name, '70', '0', '10', '0', '20', '0', '30', '0', '3', name, '1', '');
    for (const path of symbol(p.name, p.w, p.d) as Path[]) {
      for (let i = 1; i < path.length; i++) {
        const [[x1, y1], [x2, y2]] = [path[i - 1], path[i]];
        blockLines.push('0', 'LINE', ...common(record, '0', 'AcDbLine'), '10', n(x1 / mm), '20', n(y1 / mm), '30', '0', '11', n(x2 / mm), '21', n(y2 / mm), '31', '0');
      }
    }
    blockLines.push('0', 'ENDBLK', ...common(record, '0', 'AcDbBlockEnd'));
    return name;
  }

  /** The line after an INSERT and the attributes that belong to it. */
  function endOf(line: number): number {
    const attributes = field(line, 66) === '1';
    let k = line + 2;
    while (k + 1 < lines.length && (code(k) !== 0 || (attributes && ['ATTRIB', 'SEQEND'].includes(value(k))))) k += 2;
    return k;
  }
  function takeOut(line: number) {
    const end = endOf(line);
    // Other parts of the file can point at this block (a dynamic block's data,
    // a group). Deleting it would leave them pointing at nothing: hide it.
    let linked = false;
    for (let k = line; k < end; k += 2) if (code(k) === 102 && value(k).startsWith('{')) linked = true;
    if (linked) hide.add(line);
    else for (let k = line; k < end; k++) drop.add(k);
  }
  /** Moves an INSERT, with its attributes, by editing its numbers. */
  function moveInPlace(o: DxfObject, p: PlanPiece) {
    const m = shift(o, p);
    const by = p.rot - o.rotation;
    const end = endOf(o.from.line);
    for (let k = o.from.line; k < end; k += 2) {
      if (code(k) !== 0 || value(k) === 'SEQEND') continue;
      let turned = false;
      let after = -1;
      for (let j = k + 2; j < end && code(j) !== 0 && code(j) !== 101; j += 2) {
        const c = code(j);
        if ((c === 10 || c === 11) && code(j + 2) === c + 10) {
          const [x, y] = at(m, [parseFloat(value(j)) || 0, parseFloat(value(j + 2)) || 0]);
          replaced.set(j + 1, n(x));
          replaced.set(j + 3, n(y));
          if (c === 10) after = code(j + 4) === 30 ? j + 6 : j + 4;
        } else if (c === 50) { replaced.set(j + 1, n((parseFloat(value(j)) || 0) + by)); turned = true; }
      }
      if (!turned && after > 0) add(after, ['50', n(by)]);
    }
  }

  const byId = new Map(d.objects.map((o) => [o.id, o]));
  const bySource = new Map<number, DxfObject[]>();
  for (const o of d.objects) bySource.set(o.from.line, [...(bySource.get(o.from.line) ?? []), o]);
  const layerCount = new Map<string, number>();
  for (const o of d.objects) { const l = field(o.from.line, 8); if (l) layerCount.set(l, (layerCount.get(l) ?? 0) + 1); }
  const usualLayer = [...layerCount].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '0';

  const place = (p: PlanPiece) => {
    const o = p.src ? byId.get(p.src) : undefined;
    if (p.own || !o) insert(moduleBlock(p), o ? field(o.from.line, 8) || '0' : usualLayer, p.x, p.y, p.rot);
    else insertCopy(o, mul(shift(o, p), o.from.matrix));
  };
  const changed = new Map<string, PlanPiece>();
  for (const p of plan.pieces) {
    const o = p.src ? byId.get(p.src) : undefined;
    if (!isOriginal(p) || !o) { if (p.state !== 'removed') place(p); }
    else if (p.state === 'removed' || p.own || !near(o.x, p.x) || !near(o.y, p.y) || !sameAngle(o.rotation, p.rot)) changed.set(o.id, p);
  }
  for (const [line, objects] of bySource) {
    const edits = objects.filter((o) => changed.has(o.id));
    if (!edits.length) continue;
    const only = changed.get(objects[0].id);
    if (objects.length === 1 && only && only.state !== 'removed' && !only.own && !objects[0].from.nested && !(parseFloat(field(line, 230)) < 0)) { moveInPlace(objects[0], only); continue; }
    // One INSERT can stand for many pieces (a grid, or a floor saved as a
    // block): the others are put back one by one, exactly where they were.
    takeOut(line);
    for (const o of objects) {
      const p = changed.get(o.id);
      if (!p) insertCopy(o, o.from.matrix);
      else if (p.state !== 'removed') place(p);
    }
  }

  // ---- Putting it together ----
  for (const line of hide) {
    const find = (want: number) => { for (let k = line + 2; code(k) !== 0; k += 2) if (code(k) === want) return k; return 0; };
    const flag = find(60);
    if (flag) replaced.set(flag + 1, '1');
    // With the general properties, right after the layer.
    else add(find(8) ? find(8) + 2 : line + 2, ['60', '1']);
  }
  if (recordLines.length) add(records.end, recordLines);
  if (blockLines.length) {
    if (ends.BLOCKS !== undefined) add(ends.BLOCKS, blockLines);
    else add(starts.ENTITIES, ['0', 'SECTION', '2', 'BLOCKS', ...blockLines, '0', 'ENDSEC']);
  }
  if (inserts.length) add(ends.ENTITIES, inserts);
  if (modern && seedAt > 0) {
    const seed = /^[0-9a-f]{1,16}$/i.test(value(seedAt)) ? BigInt(`0x${value(seedAt)}`) : BigInt(0);
    if (top >= seed) replaced.set(seedAt + 1, (top + BigInt(1)).toString(16).toUpperCase());
  }
  const out: string[] = [];
  lines.forEach((l, i) => {
    const text = before.get(i);
    if (text) for (const t of text) out.push(t);
    if (!drop.has(i)) out.push(replaced.get(i) ?? l);
  });
  const text = out.join(eol);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}
