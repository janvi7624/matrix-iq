import { QueryTypes } from 'sequelize';
import { sequelize } from '../db';
import { sqlOrgId } from '../tenant/scoping';
import type { OptionGroup, PricingCatalogItem, PricingMaterial, RateOverrides } from './pricing';

// Interior catalogue: items, materials, price lists. Separate from the product
// catalogue by design. Raw SQL (db/migrations/20261230100000-interior-modular-design.js).
// ISOLATION RULE: organization_id always comes from sqlOrgId(), never the body.

export class ImdError extends Error {}
/** Missing, or another organization's: both answer 404 with the same message. */
export class ImdNotFoundError extends ImdError {}

export const ITEM_TYPES = ['cabinet', 'wardrobe', 'panel', 'hardware', 'material', 'appliance', 'accessory', 'service', 'other'] as const;
export const MATERIAL_KINDS = ['board', 'laminate', 'finish', 'edge_band', 'glass', 'other'] as const;
export const UNITS = ['nos', 'unit', 'sqft', 'rmt', 'set', 'lot'] as const;

export interface ImdCatalogItem extends PricingCatalogItem {
  code: string;
  item_type: string;
  category: string;
  brand: string;
  image_url: string;
  description: string;
  product_id: string | null;
  family_id: string | null;
  variant_label: string;
  reference_images: { url: string; caption: string }[];
  model_url: string;
  model_format: '' | 'glb' | 'gltf' | 'obj';
  cad_block_path: string;
  cad_format: '' | 'dxf' | 'dwg';
  cad_block_name: string;
  option_groups: OptionGroup[];
  status: 'active' | 'inactive';
  updated_at: string;
}

export interface ImdMaterial extends PricingMaterial {
  code: string;
  brand: string;
  color: string;
  has_grain: boolean;
  sheet_length_mm: number | null;
  sheet_width_mm: number | null;
  product_id: string | null;
  status: 'active' | 'inactive';
  gst_percent: number;
}

export interface ImdPriceList {
  id: string;
  name: string;
  region: string;
  is_default: boolean;
  status: 'active' | 'inactive';
  rates: { target_kind: 'item' | 'material'; target_id: string; rate: number }[];
}

async function select<T>(sql: string, replacements: Record<string, unknown>): Promise<T[]> {
  return (await sequelize.query(sql, { replacements, type: QueryTypes.SELECT })) as T[];
}

const n = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v ? String(v) : '');

function toItem(r: Record<string, unknown>): ImdCatalogItem {
  return {
    id: r.id as string,
    code: r.code as string,
    name: r.name as string,
    item_type: r.item_type as string,
    category: (r.category as string) || '',
    pricing_method: r.pricing_method as ImdCatalogItem['pricing_method'],
    unit: r.unit as string,
    rate: Number(r.rate),
    gst_percent: Number(r.gst_percent),
    brand: (r.brand as string) || '',
    image_url: (r.image_url as string) || '',
    width_mm: n(r.width_mm), height_mm: n(r.height_mm), depth_mm: n(r.depth_mm),
    min_width_mm: n(r.min_width_mm), max_width_mm: n(r.max_width_mm),
    min_height_mm: n(r.min_height_mm), max_height_mm: n(r.max_height_mm),
    min_depth_mm: n(r.min_depth_mm), max_depth_mm: n(r.max_depth_mm),
    construction: (r.construction as ImdCatalogItem['construction']) || {},
    raw_materials: (r.raw_materials as ImdCatalogItem['raw_materials']) || [],
    hardware: (r.hardware as ImdCatalogItem['hardware']) || [],
    labour_basis: r.labour_basis as ImdCatalogItem['labour_basis'],
    labour_rate: Number(r.labour_rate),
    description: (r.description as string) || '',
    product_id: (r.product_id as string) || null,
    family_id: (r.family_id as string) || null,
    variant_label: (r.variant_label as string) || '',
    reference_images: (r.reference_images as ImdCatalogItem['reference_images']) || [],
    model_url: (r.model_url as string) || '',
    model_format: ((r.model_format as string) || '') as ImdCatalogItem['model_format'],
    cad_block_path: (r.cad_block_path as string) || '',
    cad_format: ((r.cad_format as string) || '') as ImdCatalogItem['cad_format'],
    cad_block_name: (r.cad_block_name as string) || '',
    option_groups: (r.option_groups as OptionGroup[]) || [],
    status: r.status as 'active' | 'inactive',
    updated_at: iso(r.updated_at)
  };
}

function toMaterial(r: Record<string, unknown>): ImdMaterial {
  return {
    id: r.id as string,
    code: r.code as string,
    name: r.name as string,
    kind: r.kind as ImdMaterial['kind'],
    thickness_mm: n(r.thickness_mm),
    rate: Number(r.rate),
    rate_unit: r.rate_unit as ImdMaterial['rate_unit'],
    gst_percent: Number(r.gst_percent),
    brand: (r.brand as string) || '',
    color: (r.color as string) || '',
    has_grain: Boolean(r.has_grain),
    sheet_length_mm: n(r.sheet_length_mm),
    sheet_width_mm: n(r.sheet_width_mm),
    product_id: (r.product_id as string) || null,
    status: r.status as 'active' | 'inactive'
  };
}

// ---------- validation (pure, exported for tests) ----------

const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const productRef = (v: unknown) => (typeof v === 'string' && UUID_RE.test(v) ? v : null);
/** Blank means "no family"; anything else must be an id, so a bad value never silently clears the family. */
const familyRef = (v: unknown) => {
  if (v === null || v === undefined || (typeof v === 'string' && !v.trim())) return null;
  const id = productRef(v);
  if (!id) throw new ImdError('Pick a valid family.');
  return id;
};
const intOrNull = (v: unknown) => {
  if (v === null || v === undefined || v === '') return null;
  const x = Math.round(Number(v));
  if (!Number.isFinite(x) || x < 0 || x > 100000) throw new ImdError('Sizes must be between 0 and 100000 mm.');
  return x;
};
const money = (v: unknown, label: string) => {
  const x = Number(v ?? 0);
  if (!Number.isFinite(x) || x < 0) throw new ImdError(`${label} must be zero or more.`);
  return Math.round(x * 100) / 100;
};
const gst = (v: unknown) => {
  const x = Number(v ?? 18);
  if (!Number.isFinite(x) || x < 0 || x > 100) throw new ImdError('GST must be between 0 and 100%.');
  return x;
};
const lines = (v: unknown) =>
  (Array.isArray(v) ? v : [])
    .map((l) => ({ name: str((l as Record<string, unknown>)?.name, 120), qty: Number((l as Record<string, unknown>)?.qty) || 0, rate: Number((l as Record<string, unknown>)?.rate) || 0, per: (l as Record<string, unknown>)?.per === 'sqft' ? 'sqft' : 'unit' }))
    .filter((l) => l.name && l.qty > 0 && l.rate >= 0)
    .slice(0, 50);

/** http(s) or a site-relative path; anything else (javascript:, data:) is dropped. */
export function safeUrl(v: unknown): string {
  const s = str(v, 2000);
  return /^(https?:\/\/|\/(?!\/))/i.test(s) ? s : '';
}

export function normalizeImages(v: unknown): { url: string; caption: string }[] {
  return (Array.isArray(v) ? v : [])
    .map((x) => ({ url: safeUrl((x as Record<string, unknown>)?.url), caption: str((x as Record<string, unknown>)?.caption, 200) }))
    .filter((x) => x.url)
    .slice(0, 20);
}

const slug = (v: unknown) => str(v, 60).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

/** Option groups: unique keys, at least one choice, finite price changes. */
export function normalizeOptionGroups(v: unknown): OptionGroup[] {
  const out: OptionGroup[] = [];
  const seen = new Set<string>();
  for (const g0 of (Array.isArray(v) ? v : []).slice(0, 20)) {
    const g = (g0 || {}) as Record<string, unknown>;
    const label = str(g.label, 80);
    const key = slug(g.key) || slug(label);
    if (!label || !key || seen.has(key)) continue;
    const ck = new Set<string>();
    const choices = (Array.isArray(g.choices) ? g.choices : []).slice(0, 30).flatMap((c0) => {
      const c = (c0 || {}) as Record<string, unknown>;
      const cl = str(c.label, 80);
      const k = slug(c.key) || slug(cl);
      const d = Number(c.price_delta ?? 0);
      if (!cl || !k || ck.has(k)) return [];
      if (!Number.isFinite(d) || Math.abs(d) > 10000000) throw new ImdError(`Option "${cl}": enter a valid price change.`);
      ck.add(k);
      return [{ key: k, label: cl, price_delta: Math.round(d * 100) / 100, per: (c.per === 'sqft' || c.per === 'rmt' ? c.per : 'unit') as 'unit' | 'sqft' | 'rmt' }];
    });
    if (!choices.length) throw new ImdError(`Option group "${label}" needs at least one choice.`);
    seen.add(key);
    out.push({ key, label, required: Boolean(g.required), choices });
  }
  return out;
}

export function validateItemInput(body: Record<string, unknown>) {
  const name = str(body.name, 200);
  const code = str(body.code, 60);
  if (!name) throw new ImdError('Enter the item name.');
  if (!code) throw new ImdError('Enter the item code.');
  const item_type = ITEM_TYPES.includes(body.item_type as never) ? (body.item_type as string) : 'other';
  const pricing_method = ['panel', 'raw', 'fixed'].includes(body.pricing_method as string) ? (body.pricing_method as string) : 'fixed';
  const unit = UNITS.includes(body.unit as never) ? (body.unit as string) : 'nos';
  const labour_basis = ['none', 'per_unit', 'per_sqft', 'percent'].includes(body.labour_basis as string) ? (body.labour_basis as string) : 'none';
  const c = (body.construction || {}) as Record<string, unknown>;
  const construction = {
    back: Boolean(c.back),
    shelves: Math.max(0, Math.min(20, Math.round(Number(c.shelves) || 0))),
    shutters: Math.max(0, Math.min(10, Math.round(Number(c.shutters) || 0))),
    drawers: Math.max(0, Math.min(10, Math.round(Number(c.drawers) || 0)))
  };
  const out = {
    code, name, item_type, pricing_method, unit, labour_basis,
    category: str(body.category, 120),
    brand: str(body.brand, 120),
    image_url: safeUrl(body.image_url),
    description: str(body.description, 4000),
    rate: money(body.rate, 'Rate'),
    labour_rate: money(body.labour_rate, 'Labour rate'),
    gst_percent: gst(body.gst_percent),
    width_mm: intOrNull(body.width_mm), height_mm: intOrNull(body.height_mm), depth_mm: intOrNull(body.depth_mm),
    min_width_mm: intOrNull(body.min_width_mm), max_width_mm: intOrNull(body.max_width_mm),
    min_height_mm: intOrNull(body.min_height_mm), max_height_mm: intOrNull(body.max_height_mm),
    min_depth_mm: intOrNull(body.min_depth_mm), max_depth_mm: intOrNull(body.max_depth_mm),
    construction: JSON.stringify(construction),
    raw_materials: JSON.stringify(lines(body.raw_materials)),
    hardware: JSON.stringify(lines(body.hardware).map(({ name, qty, rate }) => ({ name, qty, rate }))),
    product_id: productRef(body.product_id),
    family_id: familyRef(body.family_id),
    variant_label: str(body.variant_label, 120),
    reference_images: JSON.stringify(normalizeImages(body.reference_images)),
    model_url: safeUrl(body.model_url),
    model_format: ['glb', 'gltf', 'obj'].includes(body.model_format as string) ? (body.model_format as string) : '',
    cad_block_path: safeUrl(body.cad_block_path),
    cad_format: ['dxf', 'dwg'].includes(body.cad_format as string) ? (body.cad_format as string) : '',
    cad_block_name: str(body.cad_block_name, 120),
    option_groups: JSON.stringify(normalizeOptionGroups(body.option_groups)),
    status: body.status === 'inactive' ? 'inactive' : 'active'
  };
  for (const [a, b] of [['min_width_mm', 'max_width_mm'], ['min_height_mm', 'max_height_mm'], ['min_depth_mm', 'max_depth_mm']] as const) {
    if (out[a] !== null && out[b] !== null && out[a]! > out[b]!) throw new ImdError('A minimum size is larger than its maximum.');
  }
  return out;
}

export function validateMaterialInput(body: Record<string, unknown>) {
  const name = str(body.name, 200);
  const code = str(body.code, 60);
  if (!name) throw new ImdError('Enter the material name.');
  if (!code) throw new ImdError('Enter the material code.');
  const kind = MATERIAL_KINDS.includes(body.kind as never) ? (body.kind as string) : null;
  if (!kind) throw new ImdError('Pick the material kind.');
  const rate_unit = ['sqft', 'rmt', 'unit', 'sheet'].includes(body.rate_unit as string) ? (body.rate_unit as string) : kind === 'edge_band' ? 'rmt' : 'sqft';
  const t = body.thickness_mm === '' || body.thickness_mm == null ? null : Number(body.thickness_mm);
  if (t !== null && (!Number.isFinite(t) || t <= 0 || t > 200)) throw new ImdError('Thickness must be between 0 and 200 mm.');
  return {
    code, name, kind, rate_unit,
    thickness_mm: t,
    rate: money(body.rate, 'Rate'),
    gst_percent: gst(body.gst_percent),
    brand: str(body.brand, 120),
    color: str(body.color, 120),
    has_grain: Boolean(body.has_grain),
    product_id: productRef(body.product_id),
    status: body.status === 'inactive' ? 'inactive' : 'active'
  };
}

/** Postgres unique violation, however Sequelize wraps it (its message is just "Validation error"). */
export function isUniqueViolation(e: unknown): boolean {
  const err = e as { name?: string; message?: string; parent?: { code?: string }; original?: { code?: string } } | null;
  return !!err && (err.name === 'SequelizeUniqueConstraintError' || err.parent?.code === '23505' || err.original?.code === '23505' || /unique|duplicate/i.test(err.message || ''));
}

function uniqueViolation(e: unknown): never {
  if (isUniqueViolation(e)) throw new ImdError('That code is already used. Codes must be unique.');
  throw e;
}

// ---------- items ----------

const JSON_COLS = ['construction', 'raw_materials', 'hardware', 'reference_images', 'option_groups'];

export async function listItems(opts: { includeInactive?: boolean } = {}): Promise<ImdCatalogItem[]> {
  const org = await sqlOrgId('imd items list');
  const rows = await select<Record<string, unknown>>(
    `SELECT * FROM imd_catalog_items WHERE organization_id = :org AND deleted_at IS NULL ${opts.includeInactive ? '' : "AND status = 'active'"} ORDER BY category, name`,
    { org }
  );
  return rows.map(toItem);
}

export async function saveItem(id: string | null, body: Record<string, unknown>, userId: string): Promise<ImdCatalogItem> {
  const org = await sqlOrgId('imd item save');
  const v = validateItemInput(body);
  const cols = Object.keys(v);
  // The foreign key alone would accept another organization's family.
  if (v.family_id) {
    const [fam] = await select<{ id: string }>(`SELECT id FROM imd_families WHERE organization_id = :org AND id = :familyId AND deleted_at IS NULL`, { org, familyId: v.family_id });
    if (!fam) throw new ImdNotFoundError('Family not found.');
  }
  try {
    let rows: Record<string, unknown>[];
    if (id) {
      rows = await select(
        `UPDATE imd_catalog_items SET ${cols.map((c) => `${c} = :${c}${JSON_COLS.includes(c) ? '::jsonb' : ''}`).join(', ')}, updated_by = :userId, updated_at = now()
          WHERE organization_id = :org AND id = :id AND deleted_at IS NULL RETURNING *`,
        { ...v, org, id, userId }
      );
    } else {
      rows = await select(
        `INSERT INTO imd_catalog_items (organization_id, created_by, updated_by, ${cols.join(', ')})
         VALUES (:org, :userId, :userId, ${cols.map((c) => `:${c}${JSON_COLS.includes(c) ? '::jsonb' : ''}`).join(', ')}) RETURNING *`,
        { ...v, org, userId }
      );
    }
    if (!rows[0]) throw new ImdNotFoundError('Item not found.');
    return toItem(rows[0]);
  } catch (e) {
    if (e instanceof ImdError) throw e;
    uniqueViolation(e);
  }
}

export async function deleteItem(id: string): Promise<boolean> {
  const org = await sqlOrgId('imd item delete');
  return (await select(`UPDATE imd_catalog_items SET deleted_at = now() WHERE organization_id = :org AND id = :id AND deleted_at IS NULL RETURNING id`, { org, id })).length > 0;
}

// ---------- materials ----------

export async function listMaterials(opts: { includeInactive?: boolean } = {}): Promise<ImdMaterial[]> {
  const org = await sqlOrgId('imd materials list');
  const rows = await select<Record<string, unknown>>(
    `SELECT * FROM imd_materials WHERE organization_id = :org AND deleted_at IS NULL ${opts.includeInactive ? '' : "AND status = 'active'"} ORDER BY kind, name`,
    { org }
  );
  return rows.map(toMaterial);
}

export async function saveMaterial(id: string | null, body: Record<string, unknown>, userId: string): Promise<ImdMaterial> {
  const org = await sqlOrgId('imd material save');
  const v = validateMaterialInput(body);
  const cols = Object.keys(v);
  try {
    const rows = id
      ? await select<Record<string, unknown>>(
          `UPDATE imd_materials SET ${cols.map((c) => `${c} = :${c}`).join(', ')}, updated_by = :userId, updated_at = now()
            WHERE organization_id = :org AND id = :id AND deleted_at IS NULL RETURNING *`,
          { ...v, org, id, userId }
        )
      : await select<Record<string, unknown>>(
          `INSERT INTO imd_materials (organization_id, created_by, updated_by, ${cols.join(', ')}) VALUES (:org, :userId, :userId, ${cols.map((c) => `:${c}`).join(', ')}) RETURNING *`,
          { ...v, org, userId }
        );
    if (!rows[0]) throw new ImdError('Material not found.');
    return toMaterial(rows[0]);
  } catch (e) {
    if (e instanceof ImdError) throw e;
    uniqueViolation(e);
  }
}

export async function deleteMaterial(id: string): Promise<boolean> {
  const org = await sqlOrgId('imd material delete');
  return (await select(`UPDATE imd_materials SET deleted_at = now() WHERE organization_id = :org AND id = :id AND deleted_at IS NULL RETURNING id`, { org, id })).length > 0;
}

// ---------- price lists ----------

export async function listPriceLists(): Promise<ImdPriceList[]> {
  const org = await sqlOrgId('imd price lists');
  const lists = await select<Record<string, unknown>>(
    `SELECT * FROM imd_price_lists WHERE organization_id = :org AND deleted_at IS NULL ORDER BY is_default DESC, name`,
    { org }
  );
  const rates = await select<Record<string, unknown>>(`SELECT * FROM imd_price_list_rates WHERE organization_id = :org`, { org });
  return lists.map((l) => ({
    id: l.id as string,
    name: l.name as string,
    region: (l.region as string) || '',
    is_default: Boolean(l.is_default),
    status: l.status as 'active' | 'inactive',
    rates: rates
      .filter((r) => r.price_list_id === l.id)
      .map((r) => ({ target_kind: r.target_kind as 'item' | 'material', target_id: r.target_id as string, rate: Number(r.rate) }))
  }));
}

export async function savePriceList(
  id: string | null,
  body: { name?: unknown; region?: unknown; is_default?: unknown; rates?: unknown },
  userId: string
): Promise<string> {
  const org = await sqlOrgId('imd price list save');
  const name = str(body.name, 160);
  if (!name) throw new ImdError('Enter the price list name.');
  const isDefault = Boolean(body.is_default);
  const rates = (Array.isArray(body.rates) ? body.rates : [])
    .map((r) => r as Record<string, unknown>)
    .filter((r) => (r.target_kind === 'item' || r.target_kind === 'material') && typeof r.target_id === 'string' && r.rate !== '' && r.rate != null)
    .map((r) => ({ kind: r.target_kind as string, target: r.target_id as string, rate: money(r.rate, 'Rate') }));
  return sequelize.transaction(async (transaction) => {
    const q = (sql: string, replacements: Record<string, unknown>) => sequelize.query(sql, { replacements, transaction, type: QueryTypes.SELECT }) as Promise<Record<string, unknown>[]>;
    if (isDefault) await q(`UPDATE imd_price_lists SET is_default = false WHERE organization_id = :org AND is_default`, { org });
    let listId = id;
    if (listId) {
      const r = await q(`UPDATE imd_price_lists SET name = :name, region = :region, is_default = :isDefault, updated_at = now() WHERE organization_id = :org AND id = :id AND deleted_at IS NULL RETURNING id`, { org, id: listId, name, region: str(body.region, 120), isDefault });
      if (!r[0]) throw new ImdError('Price list not found.');
    } else {
      const r = await q(`INSERT INTO imd_price_lists (organization_id, name, region, is_default, created_by) VALUES (:org, :name, :region, :isDefault, :userId) RETURNING id`, { org, name, region: str(body.region, 120), isDefault, userId });
      listId = r[0].id as string;
    }
    await q(`DELETE FROM imd_price_list_rates WHERE organization_id = :org AND price_list_id = :listId`, { org, listId });
    for (const r of rates) {
      await q(`INSERT INTO imd_price_list_rates (organization_id, price_list_id, target_kind, target_id, rate) VALUES (:org, :listId, :kind, :target, :rate)`, { org, listId, ...r });
    }
    return listId!;
  });
}

export async function deletePriceList(id: string): Promise<boolean> {
  const org = await sqlOrgId('imd price list delete');
  return (await select(`UPDATE imd_price_lists SET deleted_at = now(), is_default = false WHERE organization_id = :org AND id = :id AND deleted_at IS NULL RETURNING id`, { org, id })).length > 0;
}

/** Overrides for a design: its own price list, else the org default. */
export function overridesFrom(lists: ImdPriceList[], priceListId: string | null): RateOverrides {
  const list = lists.find((l) => l.id === priceListId) ?? lists.find((l) => l.is_default);
  const out: RateOverrides = { items: {}, materials: {} };
  for (const r of list?.rates || []) (r.target_kind === 'item' ? out.items! : out.materials!)[r.target_id] = r.rate;
  return out;
}


export interface ProductInteriorUsage {
  items: { id: string; code: string; name: string; kind: 'item' | 'material' }[];
  designs: { id: string; name: string; project_id: string; project_name: string; status: string; updated_at: string }[];
}

/** Product 360: interior catalogue entries linked to a product, and designs that use them. */
export async function productInteriorUsage(productId: string): Promise<ProductInteriorUsage> {
  if (!UUID_RE.test(productId)) return { items: [], designs: [] };
  const org = await sqlOrgId('imd product usage');
  const items = await select<Record<string, unknown>>(
    `SELECT id, code, name, 'item' AS kind FROM imd_catalog_items WHERE organization_id = :org AND product_id = :productId AND deleted_at IS NULL
     UNION ALL
     SELECT id, code, name, 'material' AS kind FROM imd_materials WHERE organization_id = :org AND product_id = :productId AND deleted_at IS NULL
     ORDER BY name`,
    { org, productId }
  );
  const designs = items.length
    ? await select<Record<string, unknown>>(
        `SELECT DISTINCT d.id, d.name, d.project_id, p.project_name, d.status, d.updated_at
           FROM imd_designs d
           JOIN projects p ON p.id = d.project_id
           JOIN imd_room_items ri ON ri.design_id = d.id AND ri.organization_id = :org
          WHERE d.organization_id = :org AND d.deleted_at IS NULL
            AND (ri.catalog_item_id IN (:ids) OR ri.materials::text ~ :matRe)
          ORDER BY d.updated_at DESC LIMIT 100`,
        { org, ids: items.map((i) => i.id), matRe: items.filter((i) => i.kind === 'material').map((i) => i.id as string).join('|') || '^$x' }
      )
    : [];
  return {
    items: items.map((i) => ({ id: i.id as string, code: i.code as string, name: i.name as string, kind: i.kind as 'item' | 'material' })),
    designs: designs.map((d) => ({ id: d.id as string, name: d.name as string, project_id: d.project_id as string, project_name: (d.project_name as string) || '', status: d.status as string, updated_at: iso(d.updated_at) }))
  };
}

// ---------- furniture library: categories and families ----------

export interface ImdCategory {
  id: string;
  name: string;
  icon: string;
  sort_order: number;
}

export interface ImdFamily {
  id: string;
  category_id: string;
  name: string;
  description: string;
  image_url: string;
  sort_order: number;
  status: 'active' | 'inactive';
}

export async function listLibrary(): Promise<{ categories: ImdCategory[]; families: ImdFamily[] }> {
  const org = await sqlOrgId('imd library list');
  const cats = await select<Record<string, unknown>>(
    `SELECT id, name, icon, sort_order FROM imd_categories WHERE organization_id = :org AND deleted_at IS NULL ORDER BY sort_order, name`,
    { org }
  );
  const fams = await select<Record<string, unknown>>(
    `SELECT id, category_id, name, description, image_url, sort_order, status FROM imd_families WHERE organization_id = :org AND deleted_at IS NULL ORDER BY sort_order, name`,
    { org }
  );
  return {
    categories: cats.map((c) => ({ id: c.id as string, name: c.name as string, icon: (c.icon as string) || '', sort_order: Number(c.sort_order) || 0 })),
    families: fams.map((f) => ({
      id: f.id as string,
      category_id: f.category_id as string,
      name: f.name as string,
      description: (f.description as string) || '',
      image_url: (f.image_url as string) || '',
      sort_order: Number(f.sort_order) || 0,
      status: f.status as 'active' | 'inactive'
    }))
  };
}

function duplicate(e: unknown, message: string): never {
  if (e instanceof ImdError) throw e;
  if (isUniqueViolation(e)) throw new ImdError(message);
  throw e;
}

export async function saveCategory(id: string | null, body: Record<string, unknown>): Promise<string> {
  const org = await sqlOrgId('imd category save');
  const name = str(body.name, 120);
  if (!name) throw new ImdError('Enter the category name.');
  const sort = Math.round(Number(body.sort_order) || 0);
  try {
    const rows = id
      ? await select<{ id: string }>(
          `UPDATE imd_categories SET name = :name, sort_order = :sort, updated_at = now() WHERE organization_id = :org AND id = :id AND deleted_at IS NULL RETURNING id`,
          { org, id, name, sort }
        )
      : await select<{ id: string }>(`INSERT INTO imd_categories (organization_id, name, sort_order) VALUES (:org, :name, :sort) RETURNING id`, { org, name, sort });
    if (!rows[0]) throw new ImdError('Category not found.');
    return rows[0].id;
  } catch (e) {
    duplicate(e, 'A category with that name already exists.');
  }
}

export async function saveFamily(id: string | null, body: Record<string, unknown>, userId: string): Promise<string> {
  const org = await sqlOrgId('imd family save');
  const name = str(body.name, 160);
  if (!name) throw new ImdError('Enter the family name.');
  const categoryId = productRef(body.category_id);
  if (!categoryId) throw new ImdError('Pick the category.');
  const [cat] = await select<{ id: string }>(`SELECT id FROM imd_categories WHERE organization_id = :org AND id = :categoryId AND deleted_at IS NULL`, { org, categoryId });
  if (!cat) throw new ImdNotFoundError('Category not found.');
  const v = {
    name,
    categoryId,
    description: str(body.description, 2000),
    image: safeUrl(body.image_url),
    sort: Math.round(Number(body.sort_order) || 0),
    status: body.status === 'inactive' ? 'inactive' : 'active'
  };
  try {
    const rows = id
      ? await select<{ id: string }>(
          `UPDATE imd_families SET category_id = :categoryId, name = :name, description = :description, image_url = :image, sort_order = :sort, status = :status, updated_by = :userId, updated_at = now()
            WHERE organization_id = :org AND id = :id AND deleted_at IS NULL RETURNING id`,
          { org, id, userId, ...v }
        )
      : await select<{ id: string }>(
          `INSERT INTO imd_families (organization_id, category_id, name, description, image_url, sort_order, status, created_by, updated_by)
           VALUES (:org, :categoryId, :name, :description, :image, :sort, :status, :userId, :userId) RETURNING id`,
          { org, userId, ...v }
        );
    if (!rows[0]) throw new ImdNotFoundError('Family not found.');
    return rows[0].id;
  } catch (e) {
    duplicate(e, 'That category already has a family with this name.');
  }
}

/** Soft-delete; a category with live families must be emptied first. */
export async function deleteCategory(id: string): Promise<boolean> {
  const org = await sqlOrgId('imd category delete');
  const [busy] = await select<{ n: number }>(`SELECT count(*)::int AS n FROM imd_families WHERE organization_id = :org AND category_id = :id AND deleted_at IS NULL`, { org, id });
  if (busy && busy.n > 0) throw new ImdError("Move or delete this category's families first.");
  return (await select(`UPDATE imd_categories SET deleted_at = now() WHERE organization_id = :org AND id = :id AND deleted_at IS NULL RETURNING id`, { org, id })).length > 0;
}

/** Soft-delete; its variants stay in the catalogue, ungrouped. */
export async function deleteFamily(id: string): Promise<boolean> {
  const org = await sqlOrgId('imd family delete');
  const ok = (await select(`UPDATE imd_families SET deleted_at = now() WHERE organization_id = :org AND id = :id AND deleted_at IS NULL RETURNING id`, { org, id })).length > 0;
  if (ok) await select(`UPDATE imd_catalog_items SET family_id = NULL WHERE organization_id = :org AND family_id = :id RETURNING id`, { org, id });
  return ok;
}
