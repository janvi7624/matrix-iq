// Reads a 2D floor plan from an ASCII DXF file. Pure: no DOM, no database, so
// the browser parses the file and tests run the same code.
//
// What comes out: line work to draw, the inserted blocks (furniture is almost
// always a block) with their real footprint, the texts, and the closed
// outlines (rooms). All coordinates stay in drawing units; `mmPerUnit` turns
// them into mm. Anything not understood is counted in `skipped`, not guessed.

export type Pt = [number, number];
export type Path = Pt[];
export type Matrix = [number, number, number, number, number, number];
/** A code, its value, and the line of the file the code is on. */
type Pair = [code: number, value: string, line: number];
interface Entity { type: string; line: number; codes: [number, string][] }
interface Block { name: string; base: Pt; entities: Entity[] }

export interface DxfObject {
  /** Its place in the file. Saved with a design's plan, so the same file must keep giving the same ids. */
  id: string;
  block: string;
  layer: string;
  /** Centre of the footprint. */
  x: number;
  y: number;
  /** Footprint along the block's own axes, before rotation. */
  w: number;
  d: number;
  rotation: number;
  paths: Path[];
  /** The INSERT it comes from, for writing the drawing back (lib/imd/dxfExport.ts). */
  from: { line: number; nested: boolean; matrix: Matrix; base: Pt };
}
export interface DxfText { text: string; x: number; y: number }
export interface DxfDrawing {
  /** $INSUNITS: 0 when the file does not say. */
  units: number;
  paths: Path[];
  /** The layer of each of `paths`. */
  layers: string[];
  closed: Path[];
  objects: DxfObject[];
  texts: DxfText[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  skipped: Record<string, number>;
  /** Too much line work: the drawing is shown in part (objects are all kept). */
  truncated: boolean;
}

export class DxfError extends Error {}

export const DXF_UNITS = [
  { key: 'mm', label: 'Millimetres', mm: 1, code: 4 },
  { key: 'cm', label: 'Centimetres', mm: 10, code: 5 },
  { key: 'm', label: 'Metres', mm: 1000, code: 6 },
  { key: 'in', label: 'Inches', mm: 25.4, code: 1 },
  { key: 'ft', label: 'Feet', mm: 304.8, code: 2 }
] as const;
export type DxfUnit = (typeof DXF_UNITS)[number]['key'];
export const mmPerUnit = (u: DxfUnit) => DXF_UNITS.find((x) => x.key === u)!.mm;

/** The unit the file states, or the likeliest one for a building plan of this size. */
export function guessUnit(d: Pick<DxfDrawing, 'units' | 'bounds'>): { unit: DxfUnit; stated: boolean } {
  const stated = DXF_UNITS.find((u) => u.code === d.units);
  if (stated) return { unit: stated.key, stated: true };
  const size = Math.max(d.bounds.maxX - d.bounds.minX, d.bounds.maxY - d.bounds.minY);
  return { unit: size > 3000 ? 'mm' : size > 150 ? 'in' : 'm', stated: false };
}

const MAX_POINTS = 300_000;
const MAX_OBJECTS = 5_000;
const MAX_DEPTH = 10;
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const MIRROR_X: Matrix = [-1, 0, 0, 1, 0, 0];

export const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]
];
export const at = (m: Matrix, [x, y]: Pt): Pt => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

const str = (e: Entity, code: number) => e.codes.find((c) => c[0] === code)?.[1] ?? '';
const num = (e: Entity, code: number, fallback = 0) => {
  const v = parseFloat(str(e, code));
  return Number.isFinite(v) ? v : fallback;
};
const pt = (e: Entity, code: number): Pt => [num(e, code), num(e, code + 10)];

/** Decodes the file's bytes, refusing the formats people upload by mistake. */
export function decodeDxf(bytes: Uint8Array): string {
  const head = String.fromCharCode(...bytes.subarray(0, 22));
  if (/^AC10\d\d/.test(head)) throw new DxfError('This is a DWG file. Open it in AutoCAD, choose Save As, pick DXF, and upload that file.');
  if (head.startsWith('AutoCAD Binary DXF')) throw new DxfError('This is a binary DXF. Save it again as an ASCII (text) DXF and upload that file.');
  if (head.startsWith('%PDF')) throw new DxfError('This is a PDF. Upload the DXF drawing instead.');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Before AutoCAD 2007, DXF text used the Windows code page.
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Text as shown: DXF escapes and MTEXT formatting removed. */
export function plainText(raw: string): string {
  return raw
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/%%[uUoOkK]/g, '')
    .replace(/\\[ACcFfHQTWp][^;\\]*;/g, '')
    .replace(/\\[P~]/g, ' ').replace(/\\[LlOoKk]/g, '').replace(/[{}]/g, '')
    .replace(/\s+/g, ' ').trim();
}

function arc(cx: number, cy: number, r: number, from: number, sweep: number): Path {
  const n = Math.max(2, Math.ceil((Math.abs(sweep) / (2 * Math.PI)) * 32));
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = from + (sweep * i) / n;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as Pt;
  });
}

/** Polyline vertices with bulges (arc segments) as plain points. */
function bulged(verts: { p: Pt; bulge: number }[], closed: boolean): Path {
  const out: Path = [];
  const count = closed ? verts.length : verts.length - 1;
  if (verts.length) out.push(verts[0].p);
  for (let i = 0; i < count; i++) {
    const a = verts[i].p;
    const b = verts[(i + 1) % verts.length].p;
    const g = verts[i].bulge;
    const chord = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (g && chord) {
      const sweep = 4 * Math.atan(g);
      const r = chord / 2 / Math.sin(sweep / 2);
      const h = r * Math.cos(sweep / 2);
      const cx = (a[0] + b[0]) / 2 - (h * (b[1] - a[1])) / chord;
      const cy = (a[1] + b[1]) / 2 + (h * (b[0] - a[0])) / chord;
      out.push(...arc(cx, cy, Math.abs(r), Math.atan2(a[1] - cy, a[0] - cx), sweep).slice(1, -1));
    }
    out.push(b);
  }
  return out;
}

const DRAWN = new Set(['LINE', 'LWPOLYLINE', 'POLYLINE', 'CIRCLE', 'ARC', 'ELLIPSE', 'SPLINE', 'SOLID', 'TRACE']);

function entityPath(e: Entity): { path: Path; closed: boolean } | null {
  switch (e.type) {
    case 'LINE': return { path: [pt(e, 10), pt(e, 11)], closed: false };
    case 'CIRCLE': return { path: arc(num(e, 10), num(e, 20), num(e, 40), 0, 2 * Math.PI), closed: false };
    case 'ARC': {
      const from = (num(e, 50) * Math.PI) / 180;
      let sweep = (num(e, 51) * Math.PI) / 180 - from;
      while (sweep <= 0) sweep += 2 * Math.PI;
      return { path: arc(num(e, 10), num(e, 20), num(e, 40), from, sweep), closed: false };
    }
    case 'ELLIPSE': {
      const c = pt(e, 10);
      const major = pt(e, 11);
      const ratio = num(e, 40, 1);
      const from = num(e, 41);
      let sweep = num(e, 42, 2 * Math.PI) - from;
      while (sweep <= 0) sweep += 2 * Math.PI;
      return {
        path: arc(0, 0, 1, from, sweep).map(([u, v]) => [c[0] + major[0] * u - major[1] * ratio * v, c[1] + major[1] * u + major[0] * ratio * v] as Pt),
        closed: false
      };
    }
    case 'LWPOLYLINE': case 'POLYLINE': {
      const verts: { p: Pt; bulge: number }[] = [];
      for (const [code, v] of e.codes) {
        if (code === 10) verts.push({ p: [parseFloat(v) || 0, 0], bulge: 0 });
        else if (code === 20 && verts.length) verts[verts.length - 1].p[1] = parseFloat(v) || 0;
        else if (code === 42 && verts.length) verts[verts.length - 1].bulge = parseFloat(v) || 0;
      }
      if (verts.length < 2) return null;
      const first = verts[0].p;
      const last = verts[verts.length - 1].p;
      const closed = (num(e, 70) & 1) === 1;
      return { path: bulged(verts, closed), closed: closed || (verts.length > 3 && Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-6) };
    }
    case 'SPLINE': {
      // Fit points lie on the curve; control points only near it, which is
      // close enough to draw and to measure a sofa.
      const read = (code: number) => {
        const out: Path = [];
        for (const [c, v] of e.codes) {
          if (c === code) out.push([parseFloat(v) || 0, 0]);
          else if (c === code + 10 && out.length) out[out.length - 1][1] = parseFloat(v) || 0;
        }
        return out;
      };
      const fit = read(11);
      const path = fit.length > 1 ? fit : read(10);
      return path.length > 1 ? { path, closed: false } : null;
    }
    case 'SOLID': case 'TRACE': {
      const [a, b, c, d] = [pt(e, 10), pt(e, 11), pt(e, 12), pt(e, 13)];
      return { path: [a, b, d, c, a], closed: false };
    }
    default: return null;
  }
}

/** Groups a section's code pairs into entities; old-style POLYLINE vertices are folded into their polyline. */
function readEntities(pairs: Pair[]): Entity[] {
  const out: Entity[] = [];
  let poly: Entity | null = null;
  for (const [code, value, line] of pairs) {
    if (code === 0) {
      const e: Entity = { type: value, line, codes: [] };
      if (value === 'POLYLINE') poly = e;
      else if (value === 'SEQEND') poly = null;
      else if (value !== 'VERTEX') poly = null;
      out.push(e);
      if (value === 'VERTEX' && poly) (e as Entity & { parent?: Entity }).parent = poly;
    } else if (out.length) {
      const e = out[out.length - 1] as Entity & { parent?: Entity };
      if (e.parent) { if (code === 10 || code === 20 || code === 42) e.parent.codes.push([code, value]); }
      // The POLYLINE header repeats a dummy 10/20 point: not a vertex.
      else if (!(e.type === 'POLYLINE' && (code === 10 || code === 20))) e.codes.push([code, value]);
    }
  }
  return out.filter((e) => e.type !== 'VERTEX' && e.type !== 'SEQEND');
}

export function parseDxf(text: string): DxfDrawing {
  const lines = text.split(/\r\n|\r|\n/);
  const pairs: Pair[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i], 10);
    if (Number.isNaN(code)) throw new DxfError('This file could not be read as a DXF drawing. It may be damaged or another type of file.');
    if (code !== 999) pairs.push([code, code === 1 || code === 3 ? lines[i + 1] : lines[i + 1].trim(), i]);
  }
  const sections: Record<string, Pair[]> = {};
  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i][0] !== 0 || pairs[i][1] !== 'SECTION' || pairs[i + 1]?.[0] !== 2) continue;
    const start = i + 2;
    let end = start;
    while (end < pairs.length && !(pairs[end][0] === 0 && pairs[end][1] === 'ENDSEC')) end++;
    sections[pairs[i + 1][1]] = pairs.slice(start, end);
    i = end;
  }
  if (!sections.ENTITIES) throw new DxfError('No drawing was found in this file. Check that it is a DXF with a floor plan in model space.');

  const header = sections.HEADER || [];
  const unitsAt = header.findIndex(([c, v]) => c === 9 && v === '$INSUNITS');
  const units = unitsAt >= 0 ? parseInt(header[unitsAt + 1]?.[1] ?? '0', 10) || 0 : 0;

  const tables = readEntities(sections.TABLES || []);
  const hidden = new Set(tables.filter((t) => t.type === 'LAYER' && ((num(t, 70) & 1) === 1 || num(t, 62, 7) < 0)).map((t) => str(t, 2)));
  // A dynamic block is inserted under a made-up name (*U12); its extended data
  // holds the handle of the block the designer actually picked.
  const byHandle = new Map(tables.filter((t) => t.type === 'BLOCK_RECORD').map((t) => [str(t, 5), str(t, 2)]));
  const realName = new Map<string, string>();
  for (const t of tables) {
    if (t.type !== 'BLOCK_RECORD' || !str(t, 2).startsWith('*U')) continue;
    const tag = t.codes.findIndex(([c, v]) => c === 1001 && v === 'AcDbBlockRepBTag');
    const handle = tag >= 0 ? t.codes.slice(tag).find(([c]) => c === 1005)?.[1] : undefined;
    const name = handle ? byHandle.get(handle) : undefined;
    if (name) realName.set(str(t, 2).toUpperCase(), name);
  }

  const blocks = new Map<string, Block>();
  let current: Block | null = null;
  for (const e of readEntities(sections.BLOCKS || [])) {
    if (e.type === 'BLOCK') {
      current = { name: str(e, 2), base: pt(e, 10), entities: [] };
      blocks.set(current.name.toUpperCase(), current);
    } else if (e.type === 'ENDBLK') current = null;
    else current?.entities.push(e);
  }

  const out: DxfDrawing = { units, paths: [], layers: [], closed: [], objects: [], texts: [], bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 }, skipped: {}, truncated: false };
  let points = 0;
  const visible = (e: Entity) => !hidden.has(str(e, 8)) && num(e, 67) !== 1 && num(e, 60) !== 1;
  const ocs = (e: Entity): Matrix => (e.type !== 'LINE' && e.type !== 'ELLIPSE' && num(e, 230, 1) < 0 ? MIRROR_X : IDENTITY);

  /** One matrix per copy: an INSERT can be a whole grid of the same block. */
  function insertMatrices(e: Entity, b: Block): Matrix[] {
    const rot = (num(e, 50) * Math.PI) / 180;
    const [cos, sin] = [Math.cos(rot), Math.sin(rot)];
    const [sx, sy] = [num(e, 41, 1) || 1, num(e, 42, 1) || 1];
    const cols = Math.min(200, Math.max(1, num(e, 70, 1)));
    const rows = Math.min(200, Math.max(1, num(e, 71, 1)));
    const list: Matrix[] = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const place: Matrix = [cos, sin, -sin, cos, num(e, 10), num(e, 20)];
      const local: Matrix = [sx, 0, 0, sy, c * num(e, 44) - b.base[0] * sx, r * num(e, 45) - b.base[1] * sy];
      list.push(mul(ocs(e), mul(place, local)));
    }
    return list;
  }

  /** All line work of a block in its own coordinates (nested blocks included). */
  const cache = new Map<string, Path[]>();
  function blockPaths(b: Block, depth: number): Path[] {
    const key = b.name.toUpperCase();
    const done = cache.get(key);
    if (done) return done;
    const list: Path[] = [];
    if (depth <= MAX_DEPTH) for (const e of b.entities) {
      if (!visible(e)) continue;
      if (e.type === 'INSERT') {
        const inner = blocks.get(str(e, 2).toUpperCase());
        if (inner && inner !== b) for (const m of insertMatrices(e, inner)) for (const p of blockPaths(inner, depth + 1)) list.push(p.map((x) => at(m, x)));
      } else {
        const p = entityPath(e);
        if (p) list.push(p.path.map((x) => at(ocs(e), x)));
      }
      if (list.length > 20_000) break;
    }
    cache.set(key, list);
    return list;
  }

  const box = (paths: Path[]) => {
    let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of paths) for (const [x, y] of p) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
    return { minX, minY, maxX, maxY };
  };

  const draw = (path: Path, layer: string) => {
    points += path.length;
    if (points > MAX_POINTS) { out.truncated = true; return; }
    out.paths.push(path);
    out.layers.push(layer);
  };

  const entities = readEntities(sections.ENTITIES);
  // The likely unit, needed to tell a whole floor saved as one block from furniture.
  const roughSize = box(entities.flatMap((e) => {
    if (!visible(e)) return [];
    if (e.type !== 'INSERT') { const p = entityPath(e); return p ? [p.path] : []; }
    const b = blocks.get(str(e, 2).toUpperCase());
    if (!b) return [];
    const [m] = insertMatrices(e, b);
    const lb = box(blockPaths(b, 0));
    return Number.isFinite(lb.minX) ? [([[lb.minX, lb.minY], [lb.maxX, lb.minY], [lb.maxX, lb.maxY], [lb.minX, lb.maxY]] as Path).map((x) => at(m, x))] : [];
  }));
  const mm = Number.isFinite(roughSize.minX) ? mmPerUnit(guessUnit({ units, bounds: roughSize }).unit) : 1;

  function walk(list: Entity[], m: Matrix, depth: number) {
    for (const e of list) {
      if (!visible(e)) continue;
      if (e.type === 'INSERT') {
        const b = blocks.get(str(e, 2).toUpperCase());
        if (!b) { out.skipped['missing block'] = (out.skipped['missing block'] || 0) + 1; continue; }
        // *D dimensions, *T tables: annotation, not things in the room.
        if (/^\*[^U]/i.test(b.name)) continue;
        const local = blockPaths(b, 0);
        const lb = box(local);
        const nested = b.entities.some((x) => x.type === 'INSERT');
        for (const im of insertMatrices(e, b)) {
          const full = mul(m, im);
          const w = (lb.maxX - lb.minX) * Math.hypot(full[0], full[1]);
          const d = (lb.maxY - lb.minY) * Math.hypot(full[2], full[3]);
          if (nested && depth < MAX_DEPTH && w * mm > 4500 && d * mm > 4500) { walk(b.entities, full, depth + 1); continue; }
          if (!(w > 0) || !(d > 0)) continue;
          if (out.objects.length >= MAX_OBJECTS) { out.truncated = true; return; }
          const c = at(full, [(lb.minX + lb.maxX) / 2, (lb.minY + lb.maxY) / 2]);
          const paths = local.map((p) => p.map((x) => at(full, x)));
          points += paths.reduce((s, p) => s + p.length, 0);
          if (points > MAX_POINTS) out.truncated = true;
          out.objects.push({
            id: `o${out.objects.length}`, block: realName.get(b.name.toUpperCase()) || b.name, layer: str(e, 8),
            x: c[0], y: c[1], w, d, rotation: (Math.atan2(full[1], full[0]) * 180) / Math.PI,
            paths: points > MAX_POINTS ? [] : paths,
            from: { line: e.line, nested: depth > 0, matrix: full, base: b.base }
          });
        }
      } else if (e.type === 'TEXT' || e.type === 'MTEXT') {
        const text = plainText(e.codes.filter(([c]) => c === 3 || c === 1).map(([, v]) => v).join(''));
        const [x, y] = at(mul(m, e.type === 'TEXT' ? ocs(e) : IDENTITY), pt(e, 10));
        if (text) out.texts.push({ text, x, y });
      } else if (DRAWN.has(e.type)) {
        const p = entityPath(e);
        if (!p) continue;
        const full = mul(m, ocs(e));
        const path = p.path.map((x) => at(full, x));
        draw(path, str(e, 8));
        if (p.closed) out.closed.push(path);
      } else if (!['ATTRIB', 'ATTDEF', 'VIEWPORT', 'POINT'].includes(e.type)) {
        out.skipped[e.type] = (out.skipped[e.type] || 0) + 1;
      }
    }
  }
  walk(entities, IDENTITY, 0);

  const b = box([...out.paths, ...out.objects.map(footprint)]);
  if (!Number.isFinite(b.minX)) throw new DxfError('This drawing is empty: nothing visible was found in model space.');
  out.bounds = b;
  return out;
}

/** The four corners of an object's footprint, in drawing units. */
export function footprint(o: Pick<DxfObject, 'x' | 'y' | 'w' | 'd' | 'rotation'>): Path {
  const a = (o.rotation * Math.PI) / 180;
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as Pt[]).map(([i, j]) => [
    o.x + (i * o.w * Math.cos(a) - j * o.d * Math.sin(a)) / 2, o.y + (i * o.w * Math.sin(a) + j * o.d * Math.cos(a)) / 2
  ] as Pt);
}
