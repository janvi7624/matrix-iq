import type { LevelComparison } from './levels';

// Interior & Modular Design — pricing engine and BOQ. Pure: no database, no
// React, so the design workspace (live BOQ), the API (authoritative totals on
// save / version / quote) and the tests all run the same code.
//
// Units: sizes in mm; board / laminate / finish rates per sq ft; edge band per
// running metre; GST per item (falls back to the catalogue item's rate).
//
// Order of operations, per line:
//   unit base   = panel cost | raw-material cost | fixed rate   (or rate override)
//   + labour    = per unit | per sq ft of face | % of base
//   × (1 + margin %)                         → unit price
//   × qty                                    → gross
//   − line discount % − design discount %    → taxable
//   × GST % of the line                      → gst
// Installation (design setting, % of taxable) is its own line at its own GST.
// Money is rounded to paise once per line; totals add rounded lines, so the
// BOQ, the quotation and the PDF always agree to the paisa.

export type PricingMethod = 'panel' | 'raw' | 'fixed';
export type MaterialKind = 'board' | 'laminate' | 'finish' | 'edge_band' | 'glass' | 'other';
export type MaterialRole = 'carcass' | 'shutter' | 'back' | 'finish' | 'edge_band';
export type LabourBasis = 'none' | 'per_unit' | 'per_sqft' | 'percent';

export interface PricingMaterial {
  id: string;
  name: string;
  kind: MaterialKind;
  rate: number;
  rate_unit: 'sqft' | 'rmt' | 'unit' | 'sheet';
  thickness_mm?: number | null;
  gst_percent?: number;
  color?: string;
}

export interface Construction {
  /** Carcass box (2 sides, top, bottom). Default true for cabinets/wardrobes. */
  carcass?: boolean;
  back?: boolean;
  shelves?: number;
  shutters?: number;
  /** Drawer fronts, counted like shutters for area/edge band. */
  drawers?: number;
  /** Edge-band every carcass front edge (default true). */
  edgeCarcassFront?: boolean;
}

export interface RawMaterialLine {
  name: string;
  qty: number;
  rate: number;
  /** 'unit' = qty × rate per item; 'sqft' = qty × rate × face area. */
  per?: 'unit' | 'sqft';
}

export interface HardwareLine {
  name: string;
  qty: number;
  rate: number;
}

export interface OptionChoice {
  key: string;
  label: string;
  price_delta: number;
  /** unit = per piece; sqft = per sq ft of face (W×H); rmt = per running metre of width. */
  per?: 'unit' | 'sqft' | 'rmt';
}

export interface OptionGroup {
  key: string;
  label: string;
  required?: boolean;
  choices: OptionChoice[];
}

/** ₹ per unit added by the chosen options; missing required groups use their first choice. */
export function optionDelta(groups: OptionGroup[] | undefined, chosen: Record<string, string> | undefined, faceSqft: number, widthMm: number): { amount: number; missing: string[]; labels: string[] } {
  let amount = 0;
  const missing: string[] = [];
  const labels: string[] = [];
  for (const g of groups || []) {
    let c = g.choices.find((x) => x.key === chosen?.[g.key]);
    if (!c && g.required) {
      c = g.choices[0];
      if (c) missing.push(g.label);
    }
    if (!c) continue;
    labels.push(`${g.label}: ${c.label}`);
    const d = Number.isFinite(c.price_delta) ? c.price_delta : 0;
    amount += c.per === 'sqft' ? d * faceSqft : c.per === 'rmt' ? d * (widthMm / 1000) : d;
  }
  return { amount, missing, labels };
}

export interface PricingCatalogItem {
  id: string;
  name: string;
  variant_label?: string;
  pricing_method: PricingMethod;
  unit: string;
  rate: number;
  gst_percent: number;
  width_mm?: number | null;
  height_mm?: number | null;
  depth_mm?: number | null;
  min_width_mm?: number | null;
  max_width_mm?: number | null;
  min_height_mm?: number | null;
  max_height_mm?: number | null;
  min_depth_mm?: number | null;
  max_depth_mm?: number | null;
  construction?: Construction;
  raw_materials?: RawMaterialLine[];
  hardware?: HardwareLine[];
  labour_basis?: LabourBasis;
  labour_rate?: number;
  option_groups?: OptionGroup[];
}

export interface PricingRoomItem {
  id: string;
  room: string;
  name?: string;
  catalogItem: PricingCatalogItem | null;
  width_mm?: number | null;
  height_mm?: number | null;
  depth_mm?: number | null;
  qty: number;
  materials?: Partial<Record<MaterialRole, string | null>>;
  /** Extra ₹ per unit from imd_item_options for the chosen materials. */
  option_extra?: number;
  /** Chosen choice key per option group key (furniture library). */
  options?: Record<string, string>;
  rate_override?: number | null;
  discount_percent?: number;
  gst_percent?: number | null;
}

export interface PricingSettings {
  wastagePercent?: number;
  marginPercent?: number;
  discountPercent?: number;
  installationPercent?: number;
  installationGstPercent?: number;
  /** Default board thickness when the carcass material has none. */
  defaultThicknessMm?: number;
}

/** Price-list overrides: rate by item id / material id. */
export interface RateOverrides {
  items?: Record<string, number>;
  materials?: Record<string, number>;
}

export interface Panel {
  name: string;
  role: MaterialRole;
  length_mm: number;
  width_mm: number;
  qty: number;
  edge_mm: number;
}

export interface BoqLine {
  id: string;
  room: string;
  name: string;
  /** Variant and chosen options, e.g. "Large · Finish: Walnut · Handle: Profile". Empty if none. */
  spec: string;
  /** Boards and finish of a panel item, for its colours in 3D: "Shutter: Walnut laminate · Body: White board". Internal, not for the client. */
  look?: string;
  size: string;
  qty: number;
  unit: string;
  method: PricingMethod | 'service';
  unit_base: number;
  unit_labour: number;
  unit_price: number;
  gross: number;
  discount: number;
  taxable: number;
  gst_percent: number;
  gst: number;
  amount: number;
  warnings: string[];
}

export interface BoqMaterialRow {
  material_id: string;
  name: string;
  kind: MaterialKind;
  unit: 'sqft' | 'rmt';
  quantity: number;
  amount: number;
}

export interface BoqHardwareRow {
  name: string;
  qty: number;
  amount: number;
}

export interface BoqTotals {
  gross: number;
  discount: number;
  taxable: number;
  gst: number;
  gst_by_rate: Record<string, number>;
  grand_total: number;
  item_count: number;
}

export interface Boq {
  lines: BoqLine[];
  materials: BoqMaterialRow[];
  hardware: BoqHardwareRow[];
  totals: BoqTotals;
  warnings: string[];
  /** Good / Better / Best, on a saved version whose proposal shows it. */
  levels?: LevelComparison;
}

export const SQFT_PER_SQMM = 1 / 92903.04;
export const DEFAULT_THICKNESS_MM = 18;

export const round2 = (n: number) => Math.round((Number.isFinite(n) ? n : 0) * 100 + Number.EPSILON * 100) / 100;
const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const pos = (v: unknown) => Math.max(0, num(v));

export function sqft(lengthMm: number, widthMm: number): number {
  return pos(lengthMm) * pos(widthMm) * SQFT_PER_SQMM;
}

/**
 * Panel list for a box item (Phase 1 rules; Phase 2's parametric builder
 * replaces this behind the same shape). t = carcass thickness.
 *   sides 2 × (H × D) · top+bottom 2 × ((W−2t) × D) · shelves n × ((W−2t) × (D−20))
 *   back 1 × (W × H) · shutters s × ((W/s − 3) × (H − 3)) · drawers like shutters over H
 * Edge band: all four edges of every shutter/drawer front; carcass front edges.
 */
export function panelsFor(W: number, H: number, D: number, c: Construction = {}, t = DEFAULT_THICKNESS_MM): Panel[] {
  W = pos(W);
  H = pos(H);
  D = pos(D);
  if (!W || !H) return [];
  const out: Panel[] = [];
  const inner = Math.max(0, W - 2 * t);
  const edgeFront = c.edgeCarcassFront !== false;
  if (c.carcass !== false && D) {
    out.push({ name: 'Side', role: 'carcass', length_mm: H, width_mm: D, qty: 2, edge_mm: edgeFront ? H : 0 });
    out.push({ name: 'Top / Bottom', role: 'carcass', length_mm: inner, width_mm: D, qty: 2, edge_mm: edgeFront ? inner : 0 });
    const shelves = Math.max(0, Math.round(num(c.shelves)));
    if (shelves) out.push({ name: 'Shelf', role: 'carcass', length_mm: inner, width_mm: Math.max(0, D - 20), qty: shelves, edge_mm: edgeFront ? inner : 0 });
  }
  if (c.back) out.push({ name: 'Back', role: 'back', length_mm: H, width_mm: W, qty: 1, edge_mm: 0 });
  const shutters = Math.max(0, Math.round(num(c.shutters)));
  const drawers = Math.max(0, Math.round(num(c.drawers)));
  if (shutters) {
    const w = Math.max(0, W / shutters - 3);
    const h = Math.max(0, H - 3);
    out.push({ name: 'Shutter', role: 'shutter', length_mm: h, width_mm: w, qty: shutters, edge_mm: 2 * (w + h) });
  }
  if (drawers) {
    const w = Math.max(0, W - 3);
    const h = Math.max(0, H / drawers - 3);
    out.push({ name: 'Drawer front', role: 'shutter', length_mm: h, width_mm: w, qty: drawers, edge_mm: 2 * (w + h) });
  }
  return out.filter((p) => p.length_mm > 0 && p.width_mm > 0);
}

function sizeWarnings(item: PricingCatalogItem, W: number, H: number, D: number): string[] {
  const w: string[] = [];
  const check = (label: string, v: number, min?: number | null, max?: number | null) => {
    if (!v) return;
    if (min && v < min) w.push(`${label} ${v} mm is below the minimum ${min} mm`);
    if (max && v > max) w.push(`${label} ${v} mm is above the maximum ${max} mm`);
  };
  check('Width', W, item.min_width_mm, item.max_width_mm);
  check('Height', H, item.min_height_mm, item.max_height_mm);
  check('Depth', D, item.min_depth_mm, item.max_depth_mm);
  return w;
}

interface Acc {
  materials: Map<string, BoqMaterialRow>;
  hardware: Map<string, BoqHardwareRow>;
}

function addMaterial(acc: Acc, m: PricingMaterial, unit: 'sqft' | 'rmt', quantity: number, amount: number) {
  const key = `${m.id}:${unit}`;
  const row = acc.materials.get(key) ?? { material_id: m.id, name: m.name, kind: m.kind, unit, quantity: 0, amount: 0 };
  row.quantity += quantity;
  row.amount += amount;
  acc.materials.set(key, row);
}

function addHardware(acc: Acc, name: string, qty: number, amount: number) {
  const row = acc.hardware.get(name) ?? { name, qty: 0, amount: 0 };
  row.qty += qty;
  row.amount += amount;
  acc.hardware.set(name, row);
}

/** Price one design and build its BOQ. */
export function priceDesign(
  items: PricingRoomItem[],
  materials: PricingMaterial[],
  settings: PricingSettings = {},
  overrides: RateOverrides = {}
): Boq {
  const matById = new Map(materials.map((m) => [m.id, m]));
  const matRate = (m: PricingMaterial) => num(overrides.materials?.[m.id], m.rate);
  const wastage = 1 + pos(settings.wastagePercent) / 100;
  const margin = 1 + num(settings.marginPercent) / 100;
  const designDiscount = Math.min(100, pos(settings.discountPercent)) / 100;
  const acc: Acc = { materials: new Map(), hardware: new Map() };
  const lines: BoqLine[] = [];
  const warnings: string[] = [];

  for (const ri of items) {
    const item = ri.catalogItem;
    const qty = pos(ri.qty) || 1;
    const name = ri.name || item?.name || 'Item';
    if (!item) {
      warnings.push(`${ri.room}: "${name}" is no longer in the catalogue`);
      continue;
    }
    const W = pos(ri.width_mm ?? item.width_mm);
    const H = pos(ri.height_mm ?? item.height_mm);
    const D = pos(ri.depth_mm ?? item.depth_mm);
    const lineWarnings = sizeWarnings(item, W, H, D);
    const face = sqft(W, H);
    const pick = (role: MaterialRole) => {
      const id = ri.materials?.[role];
      return id ? matById.get(id) : undefined;
    };

    let base = 0;
    // Per-area fixed items are priced on the measured area; the line is counted
    // in pieces (nos) and the size shows the area, so it never reads "1 sqft".
    let unitLabel = item.unit;
    let areaNote = '';
    let look = '';
    if (item.pricing_method === 'panel') {
      const carcass = pick('carcass');
      const t = num(carcass?.thickness_mm, num(settings.defaultThicknessMm, DEFAULT_THICKNESS_MM));
      const panels = panelsFor(W, H, D, { carcass: true, ...(item.construction || {}) }, t);
      if (!panels.length) lineWarnings.push('Enter width and height to price this item');
      const edge = pick('edge_band');
      const finish = pick('finish');
      look = ([['Shutter', finish ?? pick('shutter')], ['Body', carcass]] as const).flatMap(([part, m]) => (m ? [`${part}: ${[m.name, m.color].filter(Boolean).join(' ')}`] : [])).join(' · ');
      let edgeMm = 0;
      for (const p of panels) {
        const area = sqft(p.length_mm, p.width_mm) * p.qty;
        const board = p.role === 'back' ? pick('back') ?? carcass : p.role === 'shutter' ? pick('shutter') ?? carcass : carcass;
        if (board) {
          const amount = area * wastage * matRate(board);
          base += amount;
          addMaterial(acc, board, 'sqft', area * wastage * qty, amount * qty);
        } else if (area) {
          const w = `Pick a ${p.role === 'shutter' ? 'shutter' : p.role} material`;
          if (!lineWarnings.includes(w)) lineWarnings.push(w);
        }
        if (p.role === 'shutter' && finish) {
          const amount = area * wastage * matRate(finish);
          base += amount;
          addMaterial(acc, finish, 'sqft', area * wastage * qty, amount * qty);
        }
        edgeMm += p.edge_mm * p.qty;
      }
      if (edge && edgeMm) {
        const metres = (edgeMm / 1000) * wastage;
        const amount = metres * matRate(edge);
        base += amount;
        addMaterial(acc, edge, 'rmt', metres * qty, amount * qty);
      }
      for (const h of item.hardware || []) {
        const amount = pos(h.qty) * pos(h.rate);
        base += amount;
        addHardware(acc, h.name, pos(h.qty) * qty, amount * qty);
      }
    } else if (item.pricing_method === 'raw') {
      for (const r of item.raw_materials || []) {
        base += pos(r.qty) * pos(r.rate) * (r.per === 'sqft' ? face : 1);
      }
      for (const h of item.hardware || []) {
        const amount = pos(h.qty) * pos(h.rate);
        base += amount;
        addHardware(acc, h.name, pos(h.qty) * qty, amount * qty);
      }
    } else {
      const rate = num(overrides.items?.[item.id], item.rate);
      const u = item.unit.toLowerCase();
      // Bill the area / length as shown (2 decimals), so the note on the line
      // (e.g. 2 sq ft @ 200) always multiplies out to the amount charged.
      base = u === 'sqft' ? rate * round2(face) : u === 'rmt' ? rate * round2(W / 1000) : rate;
      if (u === 'sqft' && face) { unitLabel = 'nos'; areaNote = ` (${round2(face)} sq ft @ ${rate}/sq ft)`; }
      if (u === 'rmt' && W) { unitLabel = 'nos'; areaNote = ` (${round2(W / 1000)} rmt @ ${rate}/rmt)`; }
      if ((u === 'sqft' && !face) || (u === 'rmt' && !W)) lineWarnings.push(`Enter the size to price this per-${u} item`);
    }
    base += num(ri.option_extra);
    const opt = optionDelta(item.option_groups, ri.options, face, W);
    base += opt.amount;
    for (const m of opt.missing) lineWarnings.push(`${m}: using the default choice`);
    if (typeof ri.rate_override === 'number' && Number.isFinite(ri.rate_override) && ri.rate_override >= 0) base = ri.rate_override;

    const basis = item.labour_basis || 'none';
    const lr = pos(item.labour_rate);
    const labour = basis === 'per_unit' ? lr : basis === 'per_sqft' ? lr * face : basis === 'percent' ? (base * lr) / 100 : 0;

    const unitPrice = round2((base + labour) * margin);
    const gross = round2(unitPrice * qty);
    const lineDisc = Math.min(100, pos(ri.discount_percent)) / 100;
    const afterLine = gross * (1 - lineDisc);
    const taxable = round2(afterLine * (1 - designDiscount));
    const discount = round2(gross - taxable);
    const gstPct = typeof ri.gst_percent === 'number' && ri.gst_percent >= 0 ? ri.gst_percent : num(item.gst_percent, 18);
    const gst = round2((taxable * gstPct) / 100);
    lines.push({
      id: ri.id,
      room: ri.room,
      name,
      spec: [item.variant_label || '', ...opt.labels].filter(Boolean).join(' · '),
      ...(look && { look }),
      size: [W, H, D].some(Boolean) ? [W, H, D].map((v) => (v ? String(v) : '–')).join(' × ') + ' mm' + areaNote : '',
      qty,
      unit: unitLabel,
      method: item.pricing_method,
      unit_base: round2(base),
      unit_labour: round2(labour),
      unit_price: unitPrice,
      gross,
      discount,
      taxable,
      gst_percent: gstPct,
      gst,
      amount: round2(taxable + gst),
      warnings: lineWarnings
    });
    for (const w of lineWarnings) warnings.push(`${ri.room}: ${name} — ${w}`);
  }

  const installPct = pos(settings.installationPercent);
  if (installPct && lines.length) {
    const taxable = round2((lines.reduce((s, l) => s + l.taxable, 0) * installPct) / 100);
    const gstPct = num(settings.installationGstPercent, 18);
    const gst = round2((taxable * gstPct) / 100);
    lines.push({
      id: 'installation', room: 'Services', name: `Installation (${installPct}%)`, spec: '', size: '', qty: 1, unit: 'lot', method: 'service',
      unit_base: taxable, unit_labour: 0, unit_price: taxable, gross: taxable, discount: 0, taxable, gst_percent: gstPct, gst, amount: round2(taxable + gst), warnings: []
    });
  }

  const gstByRate: Record<string, number> = {};
  for (const l of lines) gstByRate[String(l.gst_percent)] = round2((gstByRate[String(l.gst_percent)] || 0) + l.gst);
  const sum = (k: 'gross' | 'discount' | 'taxable' | 'gst' | 'amount') => round2(lines.reduce((s, l) => s + l[k], 0));
  return {
    lines,
    materials: [...acc.materials.values()].map((m) => ({ ...m, quantity: round2(m.quantity), amount: round2(m.amount) })),
    hardware: [...acc.hardware.values()].map((h) => ({ ...h, amount: round2(h.amount) })),
    totals: {
      gross: sum('gross'),
      discount: sum('discount'),
      taxable: sum('taxable'),
      gst: sum('gst'),
      gst_by_rate: gstByRate,
      grand_total: sum('amount'),
      item_count: lines.filter((l) => l.method !== 'service').length
    },
    warnings
  };
}
