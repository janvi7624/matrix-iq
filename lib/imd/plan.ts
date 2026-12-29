import { head, tokens, type CadGroup, type CadRoom, type MatchLevel } from './cadMatch';
import { mmPerUnit, type DxfObject, type DxfUnit, type Path } from './dxf';

// The editable floor plan of a design. The DXF itself is never changed: a plan
// is the list of furniture pieces laid over it, each at its own place. Pure,
// so the editor, the save route and the tests share it.

export type PieceState = 'open' | 'accepted' | 'declined' | 'removed';
export interface PlanPiece {
  /** For a piece that was in the file: the id of its block (DxfObject.id). */
  id: string;
  /** The block whose lines it is drawn with; copies of it share this. */
  src: string | null;
  block: string;
  room: string;
  /** Centre, in drawing units. */
  x: number;
  y: number;
  rot: number;
  /** Size in mm along its own axes. */
  w: number;
  d: number;
  moduleId: string | null;
  name: string;
  state: PieceState;
  level: MatchLevel;
  reason: string;
  /** Drawn as the catalogue module, not as the block in the file. */
  own: boolean;
}
export interface PlanEdits {
  unit: DxfUnit;
  pieces: PlanPiece[];
  /** Room name in the drawing → what the design calls it now. */
  roomNames: Record<string, string>;
}
export interface PlanModule { id: string; name: string; width_mm?: number | null; depth_mm?: number | null }

export const MAX_PIECES = 5000;
/** For a module the catalogue has no size for. */
const NO_SIZE = 600;

export const isOriginal = (p: PlanPiece) => p.id === p.src;
export const counts = (p: PlanPiece) => p.state === 'accepted' && !!p.moduleId;

export function piecesFrom(groups: CadGroup[], objects: DxfObject[], nameOf: (moduleId: string) => string): PlanPiece[] {
  const byId = new Map(objects.map((o) => [o.id, o]));
  return groups.flatMap((g) => g.objectIds.map((id) => {
    const o = byId.get(id)!;
    return {
      id, src: id, block: g.block, room: g.room, x: o.x, y: o.y, rot: o.rotation, w: g.width_mm, d: g.depth_mm,
      moduleId: g.moduleId, name: g.moduleId ? nameOf(g.moduleId) : '', state: 'open' as const, level: g.level, reason: g.reason, own: false
    };
  }));
}

/** The same piece as another module, at that module's own size. */
export function withModule(p: PlanPiece, m: PlanModule | null): PlanPiece {
  if (!m) return { ...p, moduleId: null, name: '', state: 'open', level: 'none', reason: '' };
  const chosen = { ...p, moduleId: m.id, name: m.name, state: 'accepted' as const, level: 'good' as const, reason: 'Chosen by you' };
  if (m.id === p.moduleId) return { ...chosen, reason: p.reason };
  const w = m.width_mm || p.w;
  const d = m.depth_mm || p.d;
  // Drawn lengthwise the other way: turn it, so a wardrobe stays along its wall.
  const turn = Math.max(p.w, p.d) > 1.2 * Math.min(p.w, p.d) && Math.max(w, d) > 1.2 * Math.min(w, d) && p.w > p.d !== w > d;
  return { ...chosen, w, d, rot: turn ? turned(p.rot, 90) : p.rot, own: true };
}
export function newPiece(id: string, m: PlanModule, x: number, y: number, room: string): PlanPiece {
  return { id, src: null, block: '', room, x, y, rot: 0, w: m.width_mm || NO_SIZE, d: m.depth_mm || NO_SIZE, moduleId: m.id, name: m.name, state: 'accepted', level: 'good', reason: 'Added by you', own: true };
}
/** A copy, set down beside the piece on its right-hand side. */
export function copyPiece(p: PlanPiece, id: string, unit: DxfUnit): PlanPiece {
  const a = (p.rot * Math.PI) / 180;
  const step = (p.w + 50) / mmPerUnit(unit);
  return { ...p, id, x: p.x + step * Math.cos(a), y: p.y + step * Math.sin(a) };
}
export const turned = (rot: number, by: number) => ((((rot + by) % 360) + 360) % 360);

export interface PlanRow { key: string; pieces: PlanPiece[] }
/** Pieces that are alike (same block or module, room, size and decision) are one row to review. */
export function rowsOf(pieces: PlanPiece[], roomOrder: string[]): PlanRow[] {
  const rows = new Map<string, PlanRow>();
  for (const p of pieces) {
    const key = [p.block.toUpperCase(), p.room, p.moduleId, p.state, Math.round(p.w / 50), Math.round(p.d / 50)].join('|');
    const row = rows.get(key);
    if (row) row.pieces.push(p);
    else rows.set(key, { key, pieces: [p] });
  }
  const order = new Map(roomOrder.map((r, i) => [r, i]));
  const at = (r: PlanRow) => order.get(r.pieces[0].room) ?? 999;
  return [...rows.values()].sort((a, b) => at(a) - at(b) || a.pieces[0].room.localeCompare(b.pieces[0].room));
}

// ---- Drawing a catalogue module ----

const rect = (x1: number, y1: number, x2: number, y2: number): Path => [[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]];
/** A simple plan symbol in mm around 0,0, its back towards +y. */
export function symbol(name: string, w: number, d: number): Path[] {
  const [x, y] = [w / 2, d / 2];
  const all = rect(-x, -y, x, y);
  const back = Math.min(d * 0.22, 180);
  const kind = head(tokens(name));
  switch (kind) {
    case 'chair':
      return [all, [[-x, y - back], [x, y - back]]];
    case 'sofa':
    case 'armchair': {
      const arm = Math.min(w * 0.15, 160);
      const seats = Math.max(1, Math.round((w - 2 * arm) / 650));
      const lines: Path[] = [all, [[-x + arm, -y], [-x + arm, y - back], [x - arm, y - back], [x - arm, -y]]];
      for (let i = 1; i < seats; i++) { const at = -x + arm + ((w - 2 * arm) * i) / seats; lines.push([[at, -y], [at, y - back]]); }
      return lines;
    }
    case 'bed': {
      const pillow = rect(-x + w * 0.08, y - d * 0.24, w > 1300 ? -w * 0.04 : x - w * 0.08, y - d * 0.07);
      return [all, pillow, ...(w > 1300 ? [pillow.map(([a, b]) => [-a, b]) as Path] : []), [[-x, y - d * 0.32], [x, y - d * 0.32]]];
    }
    case 'table':
    case 'desk':
      return [all, rect(-x + w * 0.05, -y + d * 0.05, x - w * 0.05, y - d * 0.05)];
    case 'sink':
      return [all, rect(-x + w * 0.15, -y + d * 0.2, x - w * 0.15, y - d * 0.2)];
    case 'wardrobe':
      return [all, [[-x, 0], [x, 0]], [[0, -y], [0, 0]]];
    default:
      return [all, [[-x, -y], [x, y]], [[-x, y], [x, -y]]];
  }
}

// ---- Keeping the design's rooms in step ----

interface LineLike { catalog_item_id: string | null; qty: number }
interface RoomLike<L> { name: string; length_mm: number | null; width_mm: number | null; items: L[] }
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function tally(pieces: PlanPiece[]) {
  const out = new Map<string, { room: string; moduleId: string; qty: number }>();
  for (const p of pieces) {
    if (!counts(p)) continue;
    const key = `${p.room.trim().toLowerCase()}|${p.moduleId}`;
    const t = out.get(key);
    if (t) t.qty++;
    else out.set(key, { room: p.room, moduleId: p.moduleId!, qty: 1 });
  }
  return out;
}

/**
 * Carries what changed on the drawing over to the design's lines. Only the
 * difference is applied, so prices, options and items the user added by hand
 * are left as they are.
 */
export function applyPlan<L extends LineLike, R extends RoomLike<L>>(
  rooms: R[], before: PlanPiece[], after: PlanPiece[], drawn: CadRoom[],
  make: { room: (r: CadRoom) => R; line: (moduleId: string, qty: number) => L | null }
): R[] {
  const [was, now] = [tally(before), tally(after)];
  const out = rooms.map((r) => ({ ...r, items: [...r.items] }));
  // Take away first, so a piece moved between rooms does not meet its old line.
  for (const [key, t] of was) {
    let less = t.qty - (now.get(key)?.qty ?? 0);
    const room = out.find((r) => same(r.name, t.room));
    if (less <= 0 || !room) continue;
    for (let i = room.items.length - 1; i >= 0 && less > 0; i--) {
      const line = room.items[i];
      if (line.catalog_item_id !== t.moduleId) continue;
      const take = Math.min(less, line.qty);
      less -= take;
      if (line.qty - take > 0) room.items[i] = { ...line, qty: line.qty - take };
      else room.items.splice(i, 1);
    }
  }
  for (const [key, t] of now) {
    const more = t.qty - (was.get(key)?.qty ?? 0);
    if (more <= 0) continue;
    const plan = drawn.find((r) => same(r.name, t.room)) ?? { name: t.room, type: 'other', length_mm: null, width_mm: null };
    let room = out.find((r) => same(r.name, t.room));
    if (room && room.items.some((l) => l.catalog_item_id === t.moduleId)) {
      const i = room.items.map((l) => l.catalog_item_id).lastIndexOf(t.moduleId);
      room.items[i] = { ...room.items[i], qty: room.items[i].qty + more };
      continue;
    }
    const line = make.line(t.moduleId, more);
    if (!line) continue;
    if (!room) { room = make.room(plan); out.push(room); }
    else if (!room.length_mm && !room.width_mm) Object.assign(room, { length_mm: plan.length_mm, width_mm: plan.width_mm });
    room.items.push(line);
  }
  return out;
}

/** Where the design's list and its drawing no longer agree, e.g. "Dining: Dining chair, 6 on the drawing, 4 in the list". */
export function planMismatch(rooms: RoomLike<LineLike>[], pieces: PlanPiece[]): string[] {
  const names = new Map(pieces.map((p) => [p.moduleId, p.name]));
  return [...tally(pieces).values()].flatMap((t) => {
    const listed = rooms.filter((r) => same(r.name, t.room)).flatMap((r) => r.items).filter((l) => l.catalog_item_id === t.moduleId).reduce((s, l) => s + l.qty, 0);
    // More in the list is normal: not everything is drawn.
    return listed < t.qty ? [`${t.room}: ${names.get(t.moduleId)}, ${t.qty} on the drawing, ${listed} in the list`] : [];
  });
}

/** The user renamed a room in the list: the drawing follows. */
export function renameRoom<P extends PlanEdits>(plan: P, from: string, to: string): P {
  if (!to.trim() || from === to) return plan;
  const roomNames = { ...plan.roomNames };
  const known = Object.keys(roomNames).filter((k) => same(roomNames[k], from));
  for (const k of known.length ? known : [from]) roomNames[k] = to;
  return { ...plan, roomNames, pieces: plan.pieces.map((p) => (same(p.room, from) ? { ...p, room: to } : p)) };
}

// ---- What a browser may save ----

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);

export function cleanPlan(raw: unknown): (PlanEdits & { drawingId: string }) | null {
  const p = raw as Record<string, unknown> | null;
  if (!p || typeof p !== 'object' || typeof p.drawingId !== 'string' || !UUID.test(p.drawingId) || !Array.isArray(p.pieces) || p.pieces.length > MAX_PIECES) return null;
  const unit = (['mm', 'cm', 'm', 'in', 'ft'] as const).find((u) => u === p.unit);
  if (!unit) return null;
  const seen = new Set<string>();
  const pieces: PlanPiece[] = [];
  for (const r of p.pieces as Record<string, unknown>[]) {
    const [x, y, rot, w, d] = [r?.x, r?.y, r?.rot, r?.w, r?.d].map(Number);
    const id = String(r?.id ?? '');
    if (!/^[a-z0-9]{1,30}$/i.test(id) || seen.has(id) || ![x, y, rot, w, d].every(Number.isFinite) || Math.max(Math.abs(x), Math.abs(y)) > 1e12 || w <= 0 || d <= 0 || Math.max(w, d) > 100_000) return null;
    seen.add(id);
    const state = (['open', 'accepted', 'declined', 'removed'] as const).find((s) => s === r.state) ?? 'open';
    pieces.push({
      id, src: typeof r.src === 'string' && /^o\d{1,6}$/.test(r.src) ? r.src : null, block: text(r.block, 200), room: text(r.room, 160), x, y, rot: turned(rot, 0), w, d,
      moduleId: typeof r.moduleId === 'string' && UUID.test(r.moduleId) ? r.moduleId : null, name: text(r.name, 200), state,
      level: (['good', 'check', 'none'] as const).find((l) => l === r.level) ?? 'none', reason: text(r.reason, 120), own: r.own === true
    });
  }
  const roomNames = Object.fromEntries(Object.entries((p.roomNames && typeof p.roomNames === 'object' ? p.roomNames : {}) as Record<string, unknown>).slice(0, 200)
    .map(([k, v]) => [text(k, 160), text(v, 160)]).filter(([k, v]) => k && v));
  return { drawingId: p.drawingId, unit, pieces, roomNames };
}
