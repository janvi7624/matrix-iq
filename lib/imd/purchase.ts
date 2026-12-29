import { cutList, hasBoards, type CutMaterial } from './cutList';
import { finishText } from './levels';
import { optionDelta, type BoqHardwareRow, type PricingCatalogItem, type PricingRoomItem, type PricingSettings } from './pricing';

// Everything to order for a design: boards and edge band for what the workshop
// makes, hardware, raw materials, and the items bought ready-made. Pure.

export type PurchaseGroup = 'Boards and finishes' | 'Edge band' | 'Hardware' | 'Raw materials' | 'Ready-made items';
export interface PurchaseRow { group: PurchaseGroup; name: string; details: string; qty: number; unit: string; rooms: string }
export interface PurchaseList { rows: PurchaseRow[]; /** Made from boards, but no board is chosen yet. */ missing: string[]; /** Pieces larger than a sheet, not in the sheet count. */ tooBig: { name: string; pieces: number }[] }

type Item = PricingRoomItem & { catalogItem: (PricingCatalogItem & { item_type?: string; brand?: string; code?: string }) | null };

export function purchaseList(items: Item[], materials: CutMaterial[], hardware: BoqHardwareRow[], settings: PricingSettings = {}): PurchaseList {
  const cut = cutList(items, materials, settings);
  const spare = 1 + Math.max(0, settings.wastagePercent ?? 0) / 100;
  const rows: PurchaseRow[] = [
    ...cut.sheets.filter((s) => s.sheets).map((s): PurchaseRow => ({ group: 'Boards and finishes', name: s.name, details: `${s.sheet} mm`, qty: s.sheets, unit: 'sheets', rooms: '' })),
    ...cut.bands.map((b): PurchaseRow => ({ group: 'Edge band', name: b.name, details: '', qty: Math.ceil(b.metres * spare), unit: 'metres', rooms: '' })),
    ...hardware.map((h): PurchaseRow => ({ group: 'Hardware', name: h.name, details: '', qty: h.qty, unit: 'nos', rooms: '' }))
  ];
  const merged = new Map<string, { row: PurchaseRow; rooms: Set<string> }>();
  const add = (key: string, row: PurchaseRow, room: string) => {
    const at = merged.get(key) ?? { row: { ...row, qty: 0 }, rooms: new Set<string>() };
    at.row.qty += row.qty;
    at.rooms.add(room);
    merged.set(key, at);
  };
  for (const r of items) {
    const c = r.catalogItem;
    if (!c || c.item_type === 'service') continue;
    const qty = r.qty > 0 ? r.qty : 1;
    const [w, h, d] = [r.width_mm ?? c.width_mm, r.height_mm ?? c.height_mm, r.depth_mm ?? c.depth_mm];
    if (c.pricing_method === 'raw') {
      const face = ((w || 0) * (h || 0)) / 92903.04;
      for (const m of c.raw_materials ?? []) {
        const unit = m.per === 'sqft' ? 'sq ft' : 'nos';
        if (m.name && m.qty > 0) add(`raw|${m.name}|${unit}`, { group: 'Raw materials', name: m.name, details: '', qty: m.qty * qty * (m.per === 'sqft' ? face : 1), unit, rooms: '' }, r.room);
      }
      continue;
    }
    if (hasBoards(c)) continue;
    const name = r.name || c.name;
    const details = [[w, h, d].filter(Boolean).join(' × ') + (w || h || d ? ' mm' : ''), c.brand, optionDelta(c.option_groups, r.options, 0, 0).labels.join(', ') || finishText(c.option_groups, r.options)].filter(Boolean).join(' · ');
    add(`item|${c.id}|${name}|${details}`, { group: 'Ready-made items', name, details, qty, unit: 'nos', rooms: '' }, r.room);
  }
  for (const { row, rooms } of merged.values()) rows.push({ ...row, qty: Math.ceil(row.qty * 100 - 1e-6) / 100, rooms: [...rooms].join(', ') });
  const order: PurchaseGroup[] = ['Boards and finishes', 'Edge band', 'Hardware', 'Raw materials', 'Ready-made items'];
  return {
    rows: rows.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group)), missing: cut.missing,
    tooBig: cut.sheets.filter((s) => s.tooBig).map((s) => ({ name: s.name, pieces: s.tooBig }))
  };
}
