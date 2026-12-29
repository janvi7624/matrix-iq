import type { DxfDrawing, DxfObject, Path, Pt } from './dxf';

// Turns a parsed floor plan into rows to review: the same block in the same
// room is one row, matched to a catalogue module by name and size. Pure, so
// the review screen, the AI route and the tests share it. Names the rules
// cannot place are what the AI is asked about (lib/imd/cadMatchAi.ts).

export interface CadModule {
  id: string;
  code: string;
  name: string;
  category: string;
  cad_block_name: string;
  width_mm?: number | null;
  depth_mm?: number | null;
}
export type MatchLevel = 'good' | 'check' | 'none';
export interface CadRoom { name: string; type: string; length_mm: number | null; width_mm: number | null }
export interface CadGroup {
  id: string;
  block: string;
  layer: string;
  room: string;
  qty: number;
  width_mm: number;
  depth_mm: number;
  objectIds: string[];
  moduleId: string | null;
  level: MatchLevel;
  /** Why this module was suggested, in plain words. */
  reason: string;
}

export const NO_ROOM = 'Imported from CAD';

const ROOM_WORDS: [RegExp, string][] = [
  [/kitchen|pantry/i, 'kitchen'], [/dining/i, 'dining'], [/living|drawing room|hall\b|lounge|family/i, 'living'],
  [/bed ?room|\bm\.? ?bed|master|kids|guest/i, 'bedroom'], [/study|office|cabin|work ?station|meeting|conference|reception/i, 'office'],
  [/toilet|bath|\bwc\b|powder/i, 'bathroom'], [/utility|store|pooja|puja|balcony|foyer|passage|lobby/i, 'other']
];
export const roomTypeOf = (text: string) => ROOM_WORDS.find(([re]) => re.test(text))?.[1] ?? null;

/** "LIVING ROOM 16'0" x 12'0"" → "Living Room". */
export function roomName(text: string): string {
  const s = text.replace(/[\s(]*\d[\d.'"’”\s-]*(mm|cm|m|ft)?\s*[xX×*]\s*\d.*$/, '').replace(/[\s:,-]+$/, '').trim().slice(0, 60);
  return s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s./-])\p{L}/gu, (c) => c.toUpperCase()) : s;
}

const area = (p: Path) => Math.abs(p.reduce((s, [x, y], i) => { const [x2, y2] = p[(i + 1) % p.length]; return s + x * y2 - x2 * y; }, 0)) / 2;
export function inside([x, y]: Pt, poly: Path): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** Rooms: a closed outline with a room name written in it, or just the name. */
function findRooms(d: DxfDrawing, mm: number) {
  const outlines = d.closed.map((path) => ({ path, m2: (area(path) * mm * mm) / 1e6 })).filter((o) => o.m2 > 1.5 && o.m2 < 2000).sort((a, b) => a.m2 - b.m2);
  const used = new Map<string, number>();
  return d.texts.filter((t) => roomTypeOf(t.text) && t.text.length < 80).map((t) => {
    const base = roomName(t.text) || 'Room';
    const n = (used.get(base.toLowerCase()) || 0) + 1;
    used.set(base.toLowerCase(), n);
    const outline = outlines.find((o) => inside([t.x, t.y], o.path));
    const xs = outline?.path.map((p) => p[0]) || [];
    const ys = outline?.path.map((p) => p[1]) || [];
    const [a, b] = outline ? [(Math.max(...xs) - Math.min(...xs)) * mm, (Math.max(...ys) - Math.min(...ys)) * mm] : [0, 0];
    return {
      x: t.x, y: t.y, outline: outline?.path ?? null,
      room: { name: n > 1 ? `${base} ${n}` : base, type: roomTypeOf(t.text)!, length_mm: outline ? Math.round(Math.max(a, b)) : null, width_mm: outline ? Math.round(Math.min(a, b)) : null } as CadRoom
    };
  });
}

const NOT_FURNITURE = /(^|[^a-z])(door|window|win|dr|wd|ventilator|north|arrow|title|border|logo|tag|section|elevation|level|lvl|grid|column|stair|lift|car|tree|plant|people|human|dim|legend|scale)([^a-z]|$)/i;

const SYNONYMS: Record<string, string> = {
  chr: 'chair', chairs: 'chair', tbl: 'table', tables: 'table', sofas: 'sofa', couch: 'sofa', settee: 'sofa', sof: 'sofa',
  wrd: 'wardrobe', wd: 'wardrobe', wardrobes: 'wardrobe', almirah: 'wardrobe', almari: 'wardrobe', closet: 'wardrobe', wr: 'wardrobe',
  nightstand: 'bedside', centre: 'coffee', center: 'coffee', teapoy: 'coffee', tepoy: 'coffee', conference: 'meeting', conf: 'meeting',
  dbl: 'queen', double: 'queen', cupboard: 'cabinet', cab: 'cabinet', cabinets: 'cabinet', workstation: 'desk', ws: 'desk', television: 'tv',
  dressing: 'dresser', vanity: 'dresser', lounge: 'armchair', exec: 'executive', task: 'office', seater: '', seat: '', str: '', with: '', and: '', the: '', mm: '', no: '', nos: '', type: '', new: '', block: '', copy: '', furniture: '', fur: ''
};
const HEADS = ['armchair', 'chair', 'sofa', 'bedside', 'bed', 'wardrobe', 'dresser', 'desk', 'table', 'crockery', 'chimney', 'sink', 'counter', 'tv', 'cabinet', 'storage'];

export function tokens(name: string): string[] {
  const s = name.toLowerCase().replace(/night[\s_-]*stand/g, 'nightstand').replace(/arm[\s_-]*chair/g, 'armchair').replace(/(bed)[\s_-]*(side)/g, 'bedside')
    .replace(/\d{3,}/g, ' ').replace(/(\d)([a-z])/g, '$1 $2').replace(/([a-z])(\d)/g, '$1 $2');
  return [...new Set(s.split(/[^a-z0-9]+/).filter(Boolean).map((t) => SYNONYMS[t] ?? t).filter((t) => t && (t.length > 1 || /[2-9]/.test(t)) && !/^0/.test(t)))];
}
export const head = (t: string[]) => HEADS.find((h) => t.includes(h)) ?? null;
const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

/** 1 = same footprint either way round; null when the module has no size. */
export function sizeMatch(w: number, d: number, m: Pick<CadModule, 'width_mm' | 'depth_mm'>): number | null {
  if (!m.width_mm || !m.depth_mm || !w || !d) return null;
  const [a, b] = [Math.max(w, d), Math.min(w, d)];
  const [c, e] = [Math.max(m.width_mm, m.depth_mm), Math.min(m.width_mm, m.depth_mm)];
  return (Math.min(a, c) / Math.max(a, c)) * (Math.min(b, e) / Math.max(b, e));
}

export function matchModule(block: string, w: number, d: number, room: string, modules: CadModule[]): Pick<CadGroup, 'moduleId' | 'level' | 'reason'> {
  const key = flat(block);
  const exact = modules.find((m) => m.cad_block_name && flat(m.cad_block_name) === key) ?? modules.find((m) => flat(m.name) === key || flat(m.code) === key);
  if (exact) {
    const s = sizeMatch(w, d, exact);
    return s !== null && s < 0.6
      ? { moduleId: exact.id, level: 'check', reason: 'Same name, but a different size' }
      : { moduleId: exact.id, level: 'good', reason: 'Same name' };
  }
  const mine = tokens(block);
  const kind = head(mine);
  if (!kind) return { moduleId: null, level: 'none', reason: '' };
  const roomKind = roomTypeOf(room);
  const scored = modules.flatMap((m) => {
    const theirs = [...new Set([...tokens(m.name), ...tokens(m.cad_block_name)])];
    if (head(theirs) !== kind) return [];
    const common = mine.filter((t) => theirs.includes(t)).length;
    const size = sizeMatch(w, d, m) ?? 0.5;
    const near = roomKind && m.category.toLowerCase().startsWith(roomKind) ? 0.08 : 0;
    return [{ m, size, score: 0.45 * (common / mine.length) + 0.1 * (common / theirs.length) + 0.4 * size + near }];
  }).sort((a, b) => b.score - a.score);
  const [best, next] = scored;
  if (!best) return { moduleId: null, level: 'none', reason: '' };
  const clear = !next || best.score - next.score > 0.05;
  return {
    moduleId: best.m.id,
    level: best.score >= 0.72 && best.size >= 0.6 && clear ? 'good' : 'check',
    reason: best.size >= 0.8 ? 'Similar name and size' : 'Similar name, different size'
  };
}

/** The rooms of a plan, and which one a point is in. */
export function roomFinder(d: DxfDrawing, mm: number): { rooms: CadRoom[]; roomAt: (o: { x: number; y: number }) => string } {
  const rooms = findRooms(d, mm);
  const roomAt = (o: { x: number; y: number }): string => {
    const holding = rooms.filter((r) => r.outline && inside([o.x, o.y], r.outline));
    // An open-plan outline can hold two names (Living and Dining): the nearer one wins.
    const nearest = (list: typeof rooms) => list.map((r) => ({ r, far: Math.hypot(r.x - o.x, r.y - o.y) * mm })).sort((a, b) => a.far - b.far)[0];
    if (holding.length) return nearest(holding).r.room.name;
    const n = nearest(rooms);
    return n && n.far < 5000 ? n.r.room.name : NO_ROOM;
  };
  return { rooms: rooms.map((r) => r.room), roomAt };
}

/** The name to show for a block. AutoCAD calls an unnamed one *U2, which tells the reader nothing. */
export const blockLabel = (name: string) => (/^\*U\d*$/i.test(name) ? 'Unnamed block' : name);

/** The arcs in a line: points that keep to one circle, with the angle they sweep. */
function arcsIn(path: Path): { c: Pt; r: number; a: Pt; b: Pt; sweep: number }[] {
  const found = [];
  for (let i = 0; i + 3 < path.length; i++) {
    const [[x1, y1], [x2, y2], [x3, y3]] = [path[i], path[i + 1], path[i + 2]];
    const k = 2 * ((x2 - x1) * (y3 - y1) - (x3 - x1) * (y2 - y1));
    if (!k) continue;
    const [p, q] = [(x2 - x1) ** 2 + (y2 - y1) ** 2, (x3 - x1) ** 2 + (y3 - y1) ** 2];
    const c: Pt = [x1 + (p * (y3 - y1) - q * (y2 - y1)) / k, y1 + (q * (x2 - x1) - p * (x3 - x1)) / k];
    const r = Math.hypot(x1 - c[0], y1 - c[1]);
    let end = i + 2;
    while (end + 1 < path.length && Math.abs(Math.hypot(path[end + 1][0] - c[0], path[end + 1][1] - c[1]) - r) < r * 0.02) end++;
    if (end < i + 3) continue;
    let sweep = 0;
    for (let j = i; j < end; j++) {
      const turn = Math.atan2(path[j + 1][1] - c[1], path[j + 1][0] - c[0]) - Math.atan2(path[j][1] - c[1], path[j][0] - c[0]);
      sweep += Math.atan2(Math.sin(turn), Math.cos(turn));
    }
    found.push({ c, r, a: path[i], b: path[end], sweep: Math.abs(sweep) });
    i = end - 1;
  }
  return found;
}

const offLine = ([x, y]: Pt, [ax, ay]: Pt, [bx, by]: Pt) => {
  const len = (bx - ax) ** 2 + (by - ay) ** 2;
  const t = len ? Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / len)) : 0;
  return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay));
};

/**
 * A swing door, whatever its block is called: a quarter circle as wide as a
 * door, with a leaf from the hinge to one end of it. A quarter-round table or
 * a corner shower has a line to both ends.
 */
function isSwingDoor(o: DxfObject, mm: number): boolean {
  const near = (p: Pt, r: number) => o.paths.some((path) => path.some((q, i) => i > 0 && offLine(p, path[i - 1], q) < r * 0.1));
  return o.paths.some((path) => arcsIn(path).some(({ c, r, a, b, sweep }) => {
    if (r * mm < 450 || r * mm > 1600 || r < Math.max(o.w, o.d) * 0.4 || sweep < 1.2 || sweep > 1.9) return false;
    const middle = (p: Pt): Pt => [(c[0] + p[0]) / 2, (c[1] + p[1]) / 2];
    return near(middle(a), r) !== near(middle(b), r);
  }));
}

export function groupObjects(d: DxfDrawing, mm: number, modules: CadModule[]): { groups: CadGroup[]; rooms: CadRoom[]; leftOut: number } {
  const { rooms, roomAt } = roomFinder(d, mm);
  const map = new Map<string, CadGroup>();
  let leftOut = 0;
  for (const o of d.objects) {
    const [w, dep] = [Math.round(o.w * mm), Math.round(o.d * mm)];
    if (NOT_FURNITURE.test(o.block.replace(/_/g, ' ')) || Math.max(w, dep) < 200) { leftOut++; continue; }
    const room = roomAt(o);
    const match = matchModule(o.block, w, dep, room, modules);
    // Only when the name says nothing: a block called "corner table" is a table.
    if (!match.moduleId && !head(tokens(o.block)) && isSwingDoor(o, mm)) { leftOut++; continue; }
    const key = [o.block.toUpperCase(), room, Math.round(w / 50), Math.round(dep / 50)].join('|');
    const g = map.get(key);
    if (g) { g.qty++; g.objectIds.push(o.id); continue; }
    map.set(key, { id: `g${map.size + 1}`, block: o.block, layer: o.layer, room, qty: 1, width_mm: w, depth_mm: dep, objectIds: [o.id], ...match });
  }
  const order = new Map(rooms.map((r, i) => [r.name, i]));
  const groups = [...map.values()].sort((a, b) => (order.get(a.room) ?? 999) - (order.get(b.room) ?? 999));
  return { groups, rooms, leftOut };
}
