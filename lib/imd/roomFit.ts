// Does what is in the design still fit the room as measured on site? Pure.
// Only certain problems are reported: a missing size is never guessed.

export interface FitRoom { length_mm: number | null; width_mm: number | null; height_mm: number | null }
export interface FitItem { id: string; name: string; qty: number; width_mm?: number | null; height_mm?: number | null; depth_mm?: number | null; /** Cabinets and wardrobes stand against a wall. */ cabinet?: boolean }

const mm = (n: number) => `${n.toLocaleString('en-IN')} mm`;
/** From here up a cabinet takes the wall from floor to top, so nothing goes above or below it. */
const TALL = 1800;

export function roomFit(room: FitRoom, items: FitItem[]): { items: Map<string, string[]>; room: string[] } {
  const out = new Map<string, string[]>();
  const say = (id: string, text: string) => out.set(id, [...(out.get(id) ?? []), text]);
  const [long, short] = room.length_mm && room.width_mm ? [Math.max(room.length_mm, room.width_mm), Math.min(room.length_mm, room.width_mm)] : [0, 0];
  let tall = 0;
  for (const i of items) {
    const [w, h, d] = [i.width_mm || 0, i.height_mm || 0, i.depth_mm || 0];
    if (room.height_mm && h > room.height_mm) say(i.id, `${mm(h - room.height_mm)} taller than the room (${mm(room.height_mm)})`);
    if (long && (Math.max(w, d) > long || Math.min(w, d) > short)) say(i.id, `Does not fit in a room of ${long} × ${short} mm`);
    if (i.cabinet && h >= TALL) tall += w * (i.qty > 0 ? i.qty : 1);
  }
  const walls = 2 * (long + short);
  return { items: out, room: long && tall > walls ? [`The tall cabinets need ${mm(tall)} of wall, and all four walls together are ${mm(walls)}`] : [] };
}
