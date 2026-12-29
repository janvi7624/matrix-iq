import { head, inside, roomFinder, roomTypeOf, tokens } from './cadMatch';
import type { DxfDrawing, Path } from './dxf';
import { counts, type PlanPiece } from './plan';

// What the 3D view shows, worked out from the floor plan: walls to raise and
// furniture as simple solid shapes at its real size. Pure, no three.js here.

export interface Walls {
  /** Filled wall areas: an outline and the openings (rooms) in it. */
  solids: { outer: Path; holes: Path[] }[];
  /** Walls drawn as single lines. */
  lines: Path[];
}

const WALL = /wall|partition|brick|masonry|\bwal\b/i;
/** A wall is never thicker than this; anything wider is a room outline. */
const MAX_WALL = 600;

const area = (p: Path) => Math.abs(p.reduce((s, [x, y], i) => { const [x2, y2] = p[(i + 1) % p.length]; return s + x * y2 - x2 * y; }, 0)) / 2;
const around = (p: Path) => p.reduce((s, [x, y], i) => { const [x2, y2] = p[(i + 1) % p.length]; return s + Math.hypot(x2 - x, y2 - y); }, 0);

export function findWalls(d: DxfDrawing, mm: number): Walls {
  const walls = d.paths.filter((_, i) => WALL.test(d.layers[i]) && !/wallpaper|hatch|dim|text/i.test(d.layers[i]));
  const found = sortWalls(walls, d, mm);
  if (found.solids.length || found.lines.length > walls.filter((p) => d.closed.includes(p)).length) return found;
  // Only outlines, or no wall layer at all: the rooms are often drawn on a layer of their own.
  const rooms = d.closed.filter((p) => !walls.includes(p) && area(p) * mm * mm > 1.5e6 && d.texts.some((t) => roomTypeOf(t.text) && inside([t.x, t.y], p)));
  return sortWalls([...walls, ...rooms], d, mm);
}

function sortWalls(paths: Path[], d: DxfDrawing, mm: number): Walls {
  const isClosed = new Set(d.closed);
  const lines = paths.filter((p) => !isClosed.has(p));
  const rings = paths.filter((p) => isClosed.has(p)).map((path) => ({ path, a: area(path) })).filter((r) => r.a > 0).sort((x, y) => y.a - x.a);
  // Outlines inside outlines alternate: building, room, column in the room…
  const parents = rings.map((r, i) => rings.slice(0, i).map((_, k) => k).filter((k) => rings[k].a > r.a && inside(centre(r.path), rings[k].path)));
  const solids: Walls['solids'] = [];
  rings.forEach((r, i) => {
    if (parents[i].length % 2) return;
    const holes = rings.filter((_, k) => parents[k].length === parents[i].length + 1 && parents[k].includes(i));
    const wide = (2 * (r.a - holes.reduce((s, h) => s + h.a, 0))) / (around(r.path) + holes.reduce((s, h) => s + around(h.path), 0));
    if (wide * mm <= MAX_WALL) solids.push({ outer: r.path, holes: holes.map((h) => h.path) });
    else lines.push(...[r, ...holes].map((x) => [...x.path, x.path[0]]));
  });
  return { solids, lines };
}
/** A point inside the outline (its middle can lie outside an L shape). */
function centre(p: Path): [number, number] {
  const mid: [number, number] = [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length];
  return inside(mid, p) ? mid : p[0];
}

/** How far it is from a point to the first wall in a direction, in drawing units. */
function toWall(w: Walls, x: number, y: number, dx: number, dy: number): number {
  let best = Infinity;
  const rings = w.solids.flatMap((s) => [s.outer, ...s.holes]).map((p) => [...p, p[0]]);
  for (const path of [...rings, ...w.lines]) for (let i = 1; i < path.length; i++) {
    const [[ax, ay], [bx, by]] = [path[i - 1], path[i]];
    const cross = dx * (by - ay) - dy * (bx - ax);
    if (Math.abs(cross) < 1e-9) continue;
    const t = ((ax - x) * (by - ay) - (ay - y) * (bx - ax)) / cross;
    const u = ((ax - x) * dy - (ay - y) * dx) / cross;
    if (t >= 0 && u >= 0 && u <= 1) best = Math.min(best, t);
  }
  return best;
}
const BACK_TO_WALL = new Set(['sofa', 'armchair', 'bedside', 'bed', 'wardrobe', 'dresser', 'crockery', 'chimney', 'sink', 'counter', 'tv', 'cabinet', 'storage']);

/**
 * A block in a CAD file does not say which side is its front. If it would face
 * a wall right in front of it with open room behind, it was drawn the other
 * way up. Pieces drawn by us show their back on the plan, so they are left.
 */
export function backwards(p: PlanPiece, w: Walls, mm: number): boolean {
  if (p.own || !BACK_TO_WALL.has(head(tokens(p.name || p.block)) ?? '')) return false;
  const a = (p.rot * Math.PI) / 180;
  const [dx, dy] = [-Math.sin(a), Math.cos(a)];
  const gap = (way: number) => toWall(w, p.x, p.y, way * dx, way * dy) * mm - p.d / 2;
  return gap(-1) < 350 && gap(1) > 700;
}

/** Rooms of the plan where no furniture was found or placed: easy to miss in a quote. Bathrooms and passages are often empty. */
export function emptyRooms(d: DxfDrawing, mm: number, names: Record<string, string>, pieces: PlanPiece[], isRepeat: ((o: { x: number; y: number }) => boolean) | null): string[] {
  const used = new Set(pieces.filter((p) => p.state !== 'removed').map((p) => p.room));
  const { rooms } = roomFinder(d, mm);
  const labels = d.texts.filter((t) => roomTypeOf(t.text) && t.text.length < 80);
  return [...new Set(rooms.flatMap((r, i) => (r.type === 'bathroom' || r.type === 'other' || isRepeat?.(labels[i]) ? [] : [names[r.name] ?? r.name])))].filter((n) => !used.has(n));
}

/**
 * The drawing with only the first of two copies of the plan in it. Room names
 * are numbered in the whole drawing, so they are written out here to keep the
 * names the pieces have.
 */
export function firstPlan(d: DxfDrawing, mm: number, isRepeat: (o: { x: number; y: number }) => boolean): DxfDrawing {
  const { rooms } = roomFinder(d, mm);
  let n = 0;
  const texts = d.texts.map((t) => (roomTypeOf(t.text) && t.text.length < 80 ? { ...t, text: rooms[n++].name } : t)).filter((t) => !isRepeat(t));
  // A line that reaches into the other copy (a sheet border) belongs to neither.
  const mine = (p: Path) => p.every(([x, y]) => !isRepeat({ x, y }));
  const kept = d.paths.flatMap((p, i) => (mine(p) ? [i] : []));
  const objects = d.objects.filter((o) => !isRepeat(o));
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const p of [...kept.map((i) => d.paths[i]), ...objects.flatMap((o) => o.paths)]) for (const [x, y] of p) {
    bounds.minX = Math.min(bounds.minX, x); bounds.maxX = Math.max(bounds.maxX, x);
    bounds.minY = Math.min(bounds.minY, y); bounds.maxY = Math.max(bounds.maxY, y);
  }
  return { ...d, paths: kept.map((i) => d.paths[i]), layers: kept.map((i) => d.layers[i]), closed: d.closed.filter(mine), objects, texts, bounds: Number.isFinite(bounds.minX) ? bounds : d.bounds };
}

export interface RoomLabel { name: string; x: number; y: number }
export function roomLabels(d: DxfDrawing, mm: number, names: Record<string, string>): RoomLabel[] {
  const { rooms } = roomFinder(d, mm);
  return d.texts.filter((t) => roomTypeOf(t.text) && t.text.length < 80).map((t, i) => ({ name: names[rooms[i]?.name] ?? rooms[i]?.name ?? t.text, x: t.x, y: t.y }));
}

export type Finish = 'wood' | 'dark' | 'fabric' | 'cushion' | 'white' | 'metal' | 'glass' | 'plain';
/** A box in mm: middle of its base (x right, y towards the back), size, height above the floor. */
export interface Part { x: number; y: number; z: number; w: number; d: number; h: number; finish: Finish }

const HEIGHTS: Record<string, number> = { chair: 900, armchair: 850, sofa: 850, bedside: 500, bed: 1000, wardrobe: 2100, dresser: 1500, desk: 750, table: 750, crockery: 2100, chimney: 600, sink: 850, counter: 850, tv: 450, cabinet: 850, storage: 1200 };

/** A piece of furniture at its size, its back towards +y as in the plan symbol. */
export function furniture(name: string, w: number, d: number, height?: number | null): Part[] {
  const words = tokens(name);
  const kind = head(words);
  const h = height || (kind === 'table' && words.includes('coffee') ? 420 : HEIGHTS[kind ?? ''] ?? 750);
  const [X, Y] = [w / 2, d / 2];
  const part = (x: number, y: number, z: number, pw: number, pd: number, ph: number, finish: Finish): Part => ({ x, y, z, w: Math.max(5, pw), d: Math.max(5, pd), h: Math.max(5, ph), finish });
  const legs = (top: number, inset: number, t: number, finish: Finish) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => part(i * (X - inset - t / 2), j * (Y - inset - t / 2), 0, t, t, top, finish));
  /** Doors or drawers on the front of a carcass. */
  const fronts = (n: number, z: number, top: number, finish: Finish) => Array.from({ length: n }, (_, i) => part(-X + (w * (i + 0.5)) / n, -Y + 9, z + 6, w / n - 8, 18, top - z - 12, finish));
  const raised = /wall (cabinet|unit)|overhead|chimney/i.test(name) ? 1500 : 0;

  switch (kind) {
    case 'chair': {
      const seat = Math.min(460, h * 0.52);
      const back = Math.min(70, d * 0.14);
      return [...legs(seat - 60, 15, 40, 'dark'), part(0, 0, seat - 60, w * 0.94, d * 0.94, 60, 'fabric'), part(0, Y - back / 2, seat, w * 0.94, back, h - seat, 'fabric')];
    }
    case 'sofa': case 'armchair': {
      const arm = Math.min(w * 0.15, 160);
      const back = Math.min(d * 0.24, 200);
      const seats = Math.max(1, Math.round((w - 2 * arm) / 650));
      const each = (w - 2 * arm) / seats;
      return [
        part(0, 0, 60, w, d, h * 0.3, 'fabric'), part(0, Y - back / 2, 60, w, back, h - 60, 'fabric'),
        ...[-1, 1].map((i) => part(i * (X - arm / 2), 0, 60, arm, d, h * 0.66, 'fabric')),
        ...Array.from({ length: seats }, (_, i) => part(-X + arm + each * (i + 0.5), -back / 2, 60 + h * 0.3, each - 12, d - back - 12, h * 0.16, 'cushion'))
      ];
    }
    case 'bed': {
      const base = 300;
      const two = w > 1300;
      return [
        part(0, 0, 0, w, d, base, 'wood'), part(0, Y - 40, 0, w, 80, h, 'wood'), part(0, -40, base, w - 60, d - 100, 200, 'white'),
        part(0, -d * 0.17, base + 200, w - 30, d * 0.62, 30, 'cushion'),
        ...(two ? [-1, 1] : [0]).map((i) => part(i * w * 0.23, Y - 80 - d * 0.12, base + 200, two ? w * 0.38 : w * 0.7, d * 0.17, 110, 'white'))
      ];
    }
    case 'table': return [part(0, 0, h - 40, w, d, 40, 'wood'), ...legs(h - 40, 40, Math.min(70, w * 0.08), 'dark')];
    case 'desk': return [part(0, 0, h - 30, w, d, 30, 'wood'), ...[-1, 1].map((i) => part(i * (X - 15), 0, 0, 30, d - 40, h - 30, 'dark')), part(0, Y - 40, h * 0.4, w - 60, 18, h * 0.5, 'dark')];
    case 'dresser': return [part(0, 0, 0, w, d, Math.min(750, h), 'wood'), ...fronts(2, 0, Math.min(750, h), 'white'), ...(h > 800 ? [part(0, Y - 20, 750, w * 0.7, 30, h - 750, 'glass')] : [])];
    case 'bedside': return [part(0, 0, 0, w, d, h, 'wood'), part(0, -Y - 4, h * 0.52, w - 40, 14, h * 0.4, 'white'), part(0, -Y - 4, h * 0.06, w - 40, 14, h * 0.4, 'white')];
    case 'tv': return [part(0, 0, 0, w, d, Math.min(h, 500), 'wood'), ...fronts(Math.max(2, Math.round(w / 700)), 0, Math.min(h, 500), 'white'), part(0, Y - 40, Math.min(h, 500) + 150, w * 0.62, 50, w * 0.35, 'dark')];
    case 'crockery': return [part(0, 9, 0, w, d - 18, h, 'wood'), ...fronts(Math.max(1, Math.round(w / 500)), 0, h * 0.4, 'white'), ...fronts(Math.max(1, Math.round(w / 500)), h * 0.4, h, 'glass')];
    case 'sink': case 'counter': return [part(0, 9, 0, w, d - 18, h - 40, 'white'), ...fronts(Math.max(1, Math.round(w / 500)), 80, h - 40, 'wood'), part(0, 0, h - 40, w, d, 40, 'dark'), ...(kind === 'sink' ? [part(0, 0, h - 2, w * 0.6, d * 0.6, 6, 'metal')] : [])];
    case 'chimney': return [part(0, 0, raised, w, d, h * 0.3, 'metal'), part(0, Y - d * 0.2, raised + h * 0.3, w * 0.35, d * 0.4, h * 0.7, 'metal')];
    case 'wardrobe': case 'cabinet': case 'storage':
      return [part(0, 9, raised, w, d - 18, h, 'wood'), ...fronts(Math.max(1, Math.round(w / 500)), raised, raised + h, 'white')];
    default: return [part(0, 0, raised, w, d, h, 'plain')];
  }
}

// ---- Colours of the chosen finishes ----

/** Colours that replace the usual ones; `shine` is how glossy the fronts are. */
export interface Look { body?: number; front?: number; soft?: number; shine?: boolean }

// A named colour says more than a material, so colours come first.
const COLOUR_WORDS: [RegExp, number][] = [
  [/walnut/i, 0x5f4332], [/wenge/i, 0x3a2b24], [/teak/i, 0x9a6335], [/mahogany/i, 0x6b2f22], [/rosewood/i, 0x5a2d26], [/\boak\b/i, 0xc49a62], [/\bash\b/i, 0xd3bc98], [/maple|beech|birch|pine/i, 0xdcb987],
  [/off.?white|ivory|cream/i, 0xf3ecdc], [/white/i, 0xf7f7f5], [/charcoal|anthracite|graphite/i, 0x3d4247], [/black/i, 0x25262a], [/gr[ae]y/i, 0x9aa0a6], [/beige|sand/i, 0xd9c7a8], [/champagne|gold/i, 0xcbb27c],
  [/navy/i, 0x2c3e5d], [/blue/i, 0x4f74a3], [/teal/i, 0x2f7472], [/sage/i, 0x9caf98], [/olive/i, 0x7c7f4e], [/green/i, 0x5b8060], [/yellow|mustard/i, 0xd2a336], [/orange|rust|terracotta/i, 0xb9623a], [/maroon|burgundy|wine/i, 0x6f2a35], [/red/i, 0xa93a36], [/pink|blush/i, 0xd9a9a4], [/tan\b/i, 0xb07d4f], [/brown/i, 0x6d4a36],
  [/leather/i, 0x6e4330], [/mesh/i, 0x3b434d], [/premium.*fabric|velvet|suede/i, 0x52737a], [/fabric|linen/i, 0x8b98a8],
  [/veneer/i, 0x8f5f3b], [/acrylic|lacquer/i, 0xf2f3f5], [/\bpu\b|painted|duco/i, 0xb4c0b8], [/laminate|melamine/i, 0xc7a67c]
];
const SLOTS: [RegExp, 'soft' | 'front' | 'body'][] = [[/upholster|fabric|seat|cushion|leather/i, 'soft'], [/shutter|door|front|fascia/i, 'front'], [/finish|top|body|wood|colou?r|carcass|laminate|polish/i, 'body']];

/** From a price line's text, e.g. "Finish: Best: Solid teak · Handle: Profile". Indicative: a name is not a sample. */
export function lookOf(spec: string): Look {
  const look: Look = {};
  for (const part of spec.split(' · ')) {
    const at = part.indexOf(':');
    if (at < 0) continue;
    const slot = SLOTS.find(([re]) => re.test(part.slice(0, at)))?.[1];
    const value = part.slice(at + 1);
    const colour = COLOUR_WORDS.find(([re]) => re.test(value))?.[1];
    if (!slot || colour === undefined || look[slot] !== undefined) continue;
    look[slot] = colour;
    if (slot === 'front' && /gloss|acrylic|lacquer|glass/i.test(value)) look.shine = true;
  }
  return look;
}

/** What a price line says about colours: its chosen options first, then its boards. */
export const lookText = (l: { spec?: string; look?: string }) => [l.spec, l.look].filter(Boolean).join(' · ');

interface PricedLine { room: string; name: string; qty: number; spec: string; taxable: number }
const lineKey = (room: string, name: string) => `${room.trim().toLowerCase()}|${name.trim().toLowerCase()}`;

/** The price line of each piece: its own in the design, or else that of the same item in another room. */
export function lineFinder<L extends PricedLine>(lines: L[]): (p: Pick<PlanPiece, 'room' | 'name'>) => { line: L; own: boolean } | undefined {
  const exact = new Map<string, L>();
  const byName = new Map<string, L>();
  for (const l of lines) {
    const key = lineKey(l.room, l.name);
    if (!exact.has(key)) exact.set(key, l);
    if (!byName.has(l.name)) byName.set(l.name, l);
  }
  return (p) => {
    const own = exact.get(lineKey(p.room, p.name));
    const line = own ?? byName.get(p.name);
    return line && { line, own: !!own };
  };
}

/** Does the drawing show what these price lines charge for? More in the list is fine: not everything is drawn. */
export function shows(lines: PricedLine[], pieces: PlanPiece[]): boolean {
  const left = new Map<string, number>();
  for (const l of lines) left.set(lineKey(l.room, l.name), (left.get(lineKey(l.room, l.name)) ?? 0) + l.qty);
  let drawn = 0;
  for (const p of pieces) {
    if (!counts(p)) continue;
    const key = lineKey(p.room, p.name);
    const n = left.get(key) ?? 0;
    if (n < 1) return false;
    left.set(key, n - 1);
    drawn++;
  }
  return drawn > 0;
}
