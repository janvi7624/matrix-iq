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

/** Things a name can say that no module is: never guessed from their size. */
const NAMES_OTHER = /rug|carpet|mat\b|curtain|blind|light|lamp|fan\b|a\.?c\b|mirror|tub|bath|shower|toilet|\bwc\b|basin|fridge|refrig|oven|hob|stove|washing|machine|swing|piano|fire/i;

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

/** Why a piece whose name says nothing got a suggestion. The AI may overrule it. */
export const SIZE_ONLY = 'Size and room only: the name is not clear';

/** For a name like "jvujasdy": the one module for this room with the same footprint. */
function matchBySize(w: number, d: number, room: string, modules: CadModule[]): CadModule | null {
  const kind = roomTypeOf(room);
  if (!kind) return null;
  const [best, next] = modules.filter((m) => m.category.toLowerCase().startsWith(kind)).map((m) => ({ m, size: sizeMatch(w, d, m) ?? 0 })).sort((a, b) => b.size - a.size);
  return best && best.size >= 0.9 && !(next && best.size - next.size < 0.05) ? best.m : null;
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

/**
 * Architects often put the same plan on a sheet twice, say with and without
 * dimensions. When the room names repeat at one fixed distance, this tells
 * which points belong to a repeat; null when the plan is there once.
 */
export function repeatedPlan(d: DxfDrawing, mm: number): ((o: { x: number; y: number }) => boolean) | null {
  const labels = d.texts.filter((t) => roomTypeOf(t.text) && t.text.length < 80);
  if (labels.length < 6 || labels.length > 400) return null;
  const same = (a: number, b: number) => Math.abs(a - b) * mm < 100;
  const byText = new Map<string, typeof labels>();
  for (const t of labels) byText.set(t.text.trim().toLowerCase(), [...(byText.get(t.text.trim().toLowerCase()) ?? []), t]);
  // The rarest name has the fewest wrong pairs to try.
  const rare = [...byText.values()].filter((l) => l.length > 1).sort((a, b) => a.length - b.length)[0];
  if (!rare) return null;
  let repeats: typeof labels = [];
  let by: Pt = [0, 0];
  for (const a of rare) for (const b of rare) {
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    // One way only: the left (or upper) plan is the first one.
    if (a === b || dx * mm < -100 || (same(dx, 0) && dy > 0)) continue;
    const hit = labels.filter((t) => byText.get(t.text.trim().toLowerCase())!.some((s) => same(s.x + dx, t.x) && same(s.y + dy, t.y)));
    if (hit.length > repeats.length) [repeats, by] = [hit, [dx, dy]];
  }
  // At least three rooms, and every room but at most one in ten has its twin.
  if (repeats.length < 3 || repeats.length * 2 < labels.length * 0.9) return null;
  const again = new Set(repeats);
  // Where the first plan ends, measured along the way to its repeat: the widest
  // empty strip between the last name of one and the first name of the other.
  const step = Math.hypot(...by);
  const along = (x: number, y: number) => (x * by[0] + y * by[1]) / step;
  const from = Math.max(...labels.filter((t) => !again.has(t)).map((t) => along(t.x, t.y)));
  const to = Math.min(...repeats.map((t) => along(t.x, t.y)));
  if (from >= to) return (o) => again.has(labels.reduce((n, t) => (Math.hypot(t.x - o.x, t.y - o.y) < Math.hypot(n.x - o.x, n.y - o.y) ? t : n)));
  const spans = [...d.paths, ...d.objects.flatMap((o) => o.paths)].map((p) => {
    let [lo, hi] = [Infinity, -Infinity];
    for (const [x, y] of p) { const v = along(x, y); lo = Math.min(lo, v); hi = Math.max(hi, v); }
    return [lo, hi];
  }).filter(([lo, hi]) => hi > from && lo < to && hi - lo < step).sort((a, b) => a[0] - b[0]);
  let [edge, wide, end] = [(from + to) / 2, 0, from];
  for (const [lo, hi] of [...spans, [to, to]]) {
    if (lo - end > wide) [wide, edge] = [lo - end, (lo + end) / 2];
    end = Math.max(end, hi);
  }
  return (o) => along(o.x, o.y) > edge;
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
    let match = matchModule(o.block, w, dep, room, modules);
    // Only when the name says nothing: a block called "corner table" is a table.
    if (!match.moduleId && !head(tokens(o.block)) && isSwingDoor(o, mm)) { leftOut++; continue; }
    if (!match.moduleId && !NAMES_OTHER.test(o.block) && !head(tokens(o.block))) {
      const m = matchBySize(w, dep, room, modules);
      if (m) match = { moduleId: m.id, level: 'check', reason: SIZE_ONLY };
    }
    const key = [o.block.toUpperCase(), room, Math.round(w / 50), Math.round(dep / 50)].join('|');
    const g = map.get(key);
    if (g) { g.qty++; g.objectIds.push(o.id); continue; }
    map.set(key, { id: `g${map.size + 1}`, block: o.block, layer: o.layer, room, qty: 1, width_mm: w, depth_mm: dep, objectIds: [o.id], ...match });
  }
  const order = new Map(rooms.map((r, i) => [r.name, i]));
  const groups = [...map.values()].sort((a, b) => (order.get(a.room) ?? 999) - (order.get(b.room) ?? 999));
  return { groups, rooms, leftOut };
}
