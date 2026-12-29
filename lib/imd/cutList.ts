import { finishText } from './levels';
import { DEFAULT_THICKNESS_MM, panelsFor, type Construction, type OptionGroup, type PricingMaterial, type PricingRoomItem, type PricingSettings } from './pricing';

// Cutting list for the workshop: every board piece of the cabinets, and
// how many sheets they take. Items priced by board use the same panels and
// materials as their price; fixed-price ones use the details in the catalogue. Pure.

export interface CutMaterial extends PricingMaterial { has_grain?: boolean; sheet_length_mm?: number | null; sheet_width_mm?: number | null }
export interface CutRow {
  room: string; item: string; part: string; board: string; length: number; width: number; qty: number;
  /** Which edges get edge band, in words. */
  edges: string; finish: string;
}
/** Where a piece is cut on a sheet, in mm from the corner. `no` is its row in the list, from 1. */
export interface Placed { no: number; x: number; y: number; l: number; w: number }
/** Sheets cut the same way. */
export interface Layout { count: number; placed: Placed[] }
type Piece = { length: number; width: number; qty: number; no?: number };
export interface SheetNeed { id: string; name: string; sheet: string; pieces: number; sheets: number; /** Pieces larger than a sheet, not in the count. */ tooBig: number; length: number; width: number; layouts: Layout[] }
export interface CutList { rows: CutRow[]; sheets: SheetNeed[]; bands: { name: string; metres: number }[]; /** Cabinets without board details. */ skipped: string[]; missing: string[] }

type CutItem = { item_type?: string; pricing_method: string; construction?: Construction | null; option_groups?: OptionGroup[] };

/** Cabinets and wardrobes: what the workshop cuts, whatever way they are priced. */
export const isCabinet = (c: CutItem | null | undefined) => !!c && (c.pricing_method === 'panel' || c.item_type === 'cabinet' || c.item_type === 'wardrobe');

/** True when the board pieces are known. A fixed-price cabinet has them once its shelves, shutters, drawers or back are filled in. */
export function hasBoards(c: CutItem | null | undefined): boolean {
  const k = c?.construction;
  return !!c && (c.pricing_method === 'panel' || (isCabinet(c) && !!(k?.shelves || k?.shutters || k?.drawers || k?.back)));
}

/** The width a saw cut takes. */
const KERF = 4;
const SHEET: [number, number] = [2440, 1220];

/**
 * Sheets needed, laid out in strips the way a panel saw cuts them. An
 * estimate: a cutting program may do a little better.
 */
export function sheetsFor(pieces: Piece[], size: [number, number], grain: boolean): { sheets: number; tooBig: number; layouts: Layout[] } {
  const along = layOut(pieces, size, grain, false);
  if (grain) return along;
  const across = layOut(pieces, size, grain, true);
  return across.sheets < along.sheets ? across : along;
}

function layOut(pieces: Piece[], [L, W]: [number, number], grain: boolean, turned: boolean): { sheets: number; tooBig: number; layouts: Layout[] } {
  let tooBig = 0;
  const list: [number, number, number][] = [];
  for (const p of pieces) {
    // Along the grain a piece cannot be turned.
    const ways: [number, number][] = grain ? [[p.length, p.width]] : [[Math.max(p.length, p.width), Math.min(p.length, p.width)], [Math.min(p.length, p.width), Math.max(p.length, p.width)]];
    if (turned) ways.reverse();
    const way = ways.find(([l, w]) => l <= L && w <= W);
    if (!way) { tooBig += p.qty; continue; }
    for (let i = 0; i < p.qty; i++) list.push([...way, p.no ?? 0]);
  }
  list.sort((a, b) => b[1] - a[1] || b[0] - a[0] || a[2] - b[2]);
  const strips: { high: number; left: number; y: number; sheet: number }[] = [];
  const sheets: { left: number; placed: Placed[] }[] = [];
  for (const [l, w, no] of list) {
    const strip = strips.find((s) => s.high >= w && s.left >= l);
    if (strip) {
      sheets[strip.sheet].placed.push({ no, x: L - strip.left, y: strip.y, l, w });
      strip.left -= l + KERF;
      continue;
    }
    let at = sheets.findIndex((s) => s.left >= w);
    if (at < 0) at = sheets.push({ left: W, placed: [] }) - 1;
    const y = W - sheets[at].left;
    sheets[at].placed.push({ no, x: 0, y, l, w });
    sheets[at].left -= w + KERF;
    strips.push({ high: w, left: L - l - KERF, y, sheet: at });
  }
  const same = new Map<string, Layout>();
  for (const { placed } of sheets) {
    const key = JSON.stringify(placed);
    const at = same.get(key);
    if (at) at.count++; else same.set(key, { count: 1, placed });
  }
  return { sheets: sheets.length, tooBig, layouts: [...same.values()] };
}

export function cutList(items: (PricingRoomItem & { catalogItem: (PricingRoomItem['catalogItem'] & { item_type?: string }) | null })[], materials: CutMaterial[], settings: PricingSettings = {}): CutList {
  const byId = new Map(materials.map((m) => [m.id, m]));
  const rows: CutRow[] = [];
  const need = new Map<string, { m: CutMaterial; pieces: Piece[] }>();
  const bands = new Map<string, number>();
  const skipped = new Set<string>();
  const missing = new Set<string>();
  const add = (m: CutMaterial, piece: Piece) => need.set(m.id, { m, pieces: [...(need.get(m.id)?.pieces ?? []), piece] });

  for (const r of items) {
    const c = r.catalogItem;
    if (!c) continue;
    const item = r.name || c.name;
    if (!hasBoards(c)) {
      if (isCabinet(c)) skipped.add(item);
      continue;
    }
    const pick = (role: 'carcass' | 'shutter' | 'back' | 'finish' | 'edge_band') => byId.get(r.materials?.[role] ?? '');
    const carcass = pick('carcass');
    const t = carcass?.thickness_mm ?? settings.defaultThicknessMm ?? DEFAULT_THICKNESS_MM;
    const [finish, edge] = [pick('finish'), pick('edge_band')];
    for (const p of panelsFor(r.width_mm ?? c.width_mm ?? 0, r.height_mm ?? c.height_mm ?? 0, r.depth_mm ?? c.depth_mm ?? 0, { carcass: true, ...(c.construction ?? {}) }, t)) {
      const board = p.role === 'back' ? pick('back') ?? carcass : p.role === 'shutter' ? pick('shutter') ?? carcass : carcass;
      const piece = { length: Math.floor(p.length_mm), width: Math.floor(p.width_mm), qty: p.qty * (r.qty > 0 ? r.qty : 1) };
      const numbered = { ...piece, no: rows.length + 1 };
      if (board) add(board, numbered); else missing.add(item);
      const faced = p.role === 'shutter' ? finish : undefined;
      if (faced) add(faced, numbered);
      if (edge && p.edge_mm) bands.set(edge.name, (bands.get(edge.name) ?? 0) + (p.edge_mm * piece.qty) / 1000);
      rows.push({
        room: r.room, item, part: p.name, board: board?.name ?? '', ...piece,
        edges: !p.edge_mm ? 'None' : !edge ? 'Not chosen' : p.role === 'shutter' ? 'All four' : 'One, along the length', finish: faced?.name ?? (p.role === 'shutter' ? finishText(c.option_groups, r.options) : '')
      });
    }
  }
  return {
    rows, skipped: [...skipped], missing: [...missing],
    sheets: [...need.values()].map(({ m, pieces }) => {
      const size: [number, number] = [m.sheet_length_mm || SHEET[0], m.sheet_width_mm || SHEET[1]];
      return { id: m.id, name: m.name, sheet: `${size[0]} × ${size[1]}`, length: size[0], width: size[1], pieces: pieces.reduce((s, p) => s + p.qty, 0), ...sheetsFor(pieces, size, !!m.has_grain) };
    }),
    bands: [...bands].map(([name, metres]) => ({ name, metres: Math.ceil(metres * 10) / 10 }))
  };
}
