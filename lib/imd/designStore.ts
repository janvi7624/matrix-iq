import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../db';
import { sqlOrgId } from '../tenant/scoping';
import { ImdError, listItems, listMaterials, listPriceLists, overridesFrom } from './catalogStore';
import { savePlan } from './drawingStore';
import { compareLevels } from './levels';
import { priceDesign, type Boq, type PricingRoomItem, type PricingSettings } from './pricing';

// Designs on a Sales project: design → rooms → items, plus frozen versions.
// ISOLATION RULE: organization_id always comes from sqlOrgId().

export type DesignStatus = 'draft' | 'ready' | 'shared' | 'changes_requested' | 'quoted' | 'approved' | 'cancelled';

export interface DesignRoomItem {
  id: string;
  catalog_item_id: string | null;
  name: string;
  width_mm: number | null;
  height_mm: number | null;
  depth_mm: number | null;
  qty: number;
  materials: Record<string, string | null>;
  rate_override: number | null;
  discount_percent: number;
  gst_percent: number | null;
  notes: string;
  /** Chosen choice key per option group (furniture library). */
  options: Record<string, string>;
}

export interface DesignRoom {
  id: string;
  name: string;
  room_type: string;
  length_mm: number | null;
  width_mm: number | null;
  height_mm: number | null;
  notes: string;
  items: DesignRoomItem[];
}

export interface DesignSummary {
  id: string;
  project_id: string;
  project_name: string;
  client_name: string;
  name: string;
  status: DesignStatus;
  current_version: number;
  grand_total: number | null;
  created_by_name: string;
  updated_at: string;
}

export interface DesignRecord extends DesignSummary {
  price_list_id: string | null;
  settings: PricingSettings;
  notes: string;
  rooms: DesignRoom[];
}

export interface DesignVersion {
  id: string;
  version_no: number;
  label: string;
  totals: Boq['totals'];
  quotation_id: string | null;
  created_by_name: string;
  created_at: string;
}

async function select<T>(sql: string, replacements: Record<string, unknown>, transaction?: Transaction): Promise<T[]> {
  return (await sequelize.query(sql, { replacements, type: QueryTypes.SELECT, transaction })) as T[];
}
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v ? String(v) : '');
const n = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SUMMARY_SQL = `
  SELECT d.*, p.project_name, p.client_name,
         COALESCE(NULLIF(u.name, ''), u.username, '') AS created_by_name,
         (SELECT (v.totals->>'grand_total')::numeric FROM imd_design_versions v
           WHERE v.design_id = d.id ORDER BY v.version_no DESC LIMIT 1) AS grand_total
    FROM imd_designs d
    JOIN projects p ON p.id = d.project_id
    LEFT JOIN users u ON u.id = d.created_by`;

function toSummary(r: Record<string, unknown>): DesignSummary {
  return {
    id: r.id as string,
    project_id: r.project_id as string,
    project_name: (r.project_name as string) || '',
    client_name: (r.client_name as string) || '',
    name: r.name as string,
    status: r.status as DesignStatus,
    current_version: Number(r.current_version) || 0,
    grand_total: n(r.grand_total),
    created_by_name: (r.created_by_name as string) || '',
    updated_at: iso(r.updated_at)
  };
}

export async function listDesigns(opts: { projectId?: string } = {}): Promise<DesignSummary[]> {
  const org = await sqlOrgId('imd designs list');
  const rows = await select<Record<string, unknown>>(
    `${SUMMARY_SQL} WHERE d.organization_id = :org AND d.deleted_at IS NULL ${opts.projectId ? 'AND d.project_id = :projectId' : ''} ORDER BY d.updated_at DESC LIMIT 500`,
    { org, projectId: opts.projectId ?? null }
  );
  return rows.map(toSummary);
}

export async function getDesign(id: string): Promise<DesignRecord | null> {
  if (!UUID.test(id)) return null;
  const org = await sqlOrgId('imd design get');
  const [row] = await select<Record<string, unknown>>(`${SUMMARY_SQL} WHERE d.organization_id = :org AND d.id = :id AND d.deleted_at IS NULL`, { org, id });
  if (!row) return null;
  const rooms = await select<Record<string, unknown>>(`SELECT * FROM imd_rooms WHERE organization_id = :org AND design_id = :id ORDER BY sort_order, created_at`, { org, id });
  const items = await select<Record<string, unknown>>(`SELECT * FROM imd_room_items WHERE organization_id = :org AND design_id = :id ORDER BY sort_order, created_at`, { org, id });
  return {
    ...toSummary(row),
    price_list_id: (row.price_list_id as string) || null,
    settings: (row.settings as PricingSettings) || {},
    notes: (row.notes as string) || '',
    rooms: rooms.map((r) => ({
      id: r.id as string,
      name: r.name as string,
      room_type: (r.room_type as string) || 'other',
      length_mm: n(r.length_mm), width_mm: n(r.width_mm), height_mm: n(r.height_mm),
      notes: (r.notes as string) || '',
      items: items
        .filter((i) => i.room_id === r.id)
        .map((i) => ({
          id: i.id as string,
          catalog_item_id: (i.catalog_item_id as string) || null,
          name: i.name as string,
          width_mm: n(i.width_mm), height_mm: n(i.height_mm), depth_mm: n(i.depth_mm),
          qty: Number(i.qty),
          materials: (i.materials as Record<string, string | null>) || {},
          rate_override: n(i.rate_override),
          discount_percent: Number(i.discount_percent) || 0,
          gst_percent: n(i.gst_percent),
          notes: (i.notes as string) || '',
          options: (i.options as Record<string, string>) || {}
        }))
    }))
  };
}

export async function createDesign(input: { projectId: string; name: string; userId: string }): Promise<string> {
  const org = await sqlOrgId('imd design create');
  const name = input.name.trim().slice(0, 200);
  if (!name) throw new ImdError('Enter the design name.');
  const [p] = await select<{ id: string }>(`SELECT id FROM projects WHERE id = :pid AND organization_id = :org`, { pid: input.projectId, org });
  if (!p) throw new ImdError('Project not found.');
  const [row] = await select<{ id: string }>(
    `INSERT INTO imd_designs (organization_id, project_id, name, created_by, settings)
     VALUES (:org, :pid, :name, :userId, :settings::jsonb) RETURNING id`,
    { org, pid: input.projectId, name, userId: input.userId, settings: JSON.stringify({ wastagePercent: 10, marginPercent: 0, discountPercent: 0, installationPercent: 0, installationGstPercent: 18 }) }
  );
  return row.id;
}

const clampPct = (v: unknown, max = 100) => Math.max(0, Math.min(max, Number(v) || 0));
const size = (v: unknown) => {
  if (v === null || v === undefined || v === '') return null;
  const x = Math.round(Number(v));
  return Number.isFinite(x) && x >= 0 && x <= 100000 ? x : null;
};

/** Validate a whole workspace payload (pure, exported for tests). */
export function normalizeWorkspace(body: Record<string, unknown>) {
  const s = (body.settings || {}) as Record<string, unknown>;
  const settings: PricingSettings = {
    wastagePercent: clampPct(s.wastagePercent, 50),
    marginPercent: clampPct(s.marginPercent, 500),
    discountPercent: clampPct(s.discountPercent),
    installationPercent: clampPct(s.installationPercent, 50),
    installationGstPercent: clampPct(s.installationGstPercent ?? 18)
  };
  const rooms = (Array.isArray(body.rooms) ? body.rooms : []).slice(0, 60).map((r0) => {
    const r = r0 as Record<string, unknown>;
    const name = String(r.name ?? '').trim().slice(0, 160);
    if (!name) throw new ImdError('Every room needs a name.');
    return {
      name,
      room_type: String(r.room_type ?? 'other').slice(0, 40),
      length_mm: size(r.length_mm), width_mm: size(r.width_mm), height_mm: size(r.height_mm),
      notes: String(r.notes ?? '').slice(0, 2000),
      items: (Array.isArray(r.items) ? r.items : []).slice(0, 200).map((i0) => {
        const i = i0 as Record<string, unknown>;
        const qty = Number(i.qty);
        const mats: Record<string, string | null> = {};
        for (const [k, v] of Object.entries((i.materials || {}) as Record<string, unknown>)) {
          if (['carcass', 'shutter', 'back', 'finish', 'edge_band'].includes(k)) mats[k] = typeof v === 'string' && UUID.test(v) ? v : null;
        }
        const opts: Record<string, string> = {};
        for (const [k, v] of Object.entries((i.options || {}) as Record<string, unknown>).slice(0, 20)) {
          if (/^[a-z0-9_]{1,60}$/.test(k) && typeof v === 'string' && /^[a-z0-9_]{1,60}$/.test(v)) opts[k] = v;
        }
        const ro = i.rate_override === '' || i.rate_override == null ? null : Number(i.rate_override);
        const g = i.gst_percent === '' || i.gst_percent == null ? null : Number(i.gst_percent);
        return {
          catalog_item_id: typeof i.catalog_item_id === 'string' && UUID.test(i.catalog_item_id) ? i.catalog_item_id : null,
          name: String(i.name ?? '').trim().slice(0, 200) || 'Item',
          width_mm: size(i.width_mm), height_mm: size(i.height_mm), depth_mm: size(i.depth_mm),
          qty: Number.isFinite(qty) && qty > 0 ? Math.min(qty, 100000) : 1,
          materials: mats,
          rate_override: ro !== null && Number.isFinite(ro) && ro >= 0 ? ro : null,
          discount_percent: clampPct(i.discount_percent),
          gst_percent: g !== null && Number.isFinite(g) && g >= 0 && g <= 100 ? g : null,
          notes: String(i.notes ?? '').slice(0, 2000),
          options: opts
        };
      })
    };
  });
  return { settings, rooms, name: String(body.name ?? '').trim().slice(0, 200), notes: String(body.notes ?? '').slice(0, 4000), price_list_id: typeof body.price_list_id === 'string' && UUID.test(body.price_list_id) ? body.price_list_id : null };
}

/** Replace rooms/items and settings, and the drawing when `plan` is sent, in one transaction. */
export async function saveWorkspace(id: string, body: Record<string, unknown>): Promise<void> {
  const org = await sqlOrgId('imd design save');
  const w = normalizeWorkspace(body);
  await sequelize.transaction(async (t) => {
    const [d] = await select<{ status: string }>(`SELECT status FROM imd_designs WHERE organization_id = :org AND id = :id AND deleted_at IS NULL FOR UPDATE`, { org, id }, t);
    if (!d) throw new ImdError('Design not found.');
    if (d.status === 'approved' || d.status === 'cancelled') throw new ImdError(`This design is ${d.status} and can no longer be edited.`);
    await select(
      `UPDATE imd_designs SET name = COALESCE(NULLIF(:name, ''), name), notes = :notes, settings = :settings::jsonb, price_list_id = :pl, updated_at = now(),
              status = CASE WHEN status IN ('shared','quoted','changes_requested') THEN status ELSE 'draft' END
        WHERE organization_id = :org AND id = :id RETURNING id`,
      { org, id, name: w.name, notes: w.notes, settings: JSON.stringify(w.settings), pl: w.price_list_id },
      t
    );
    await sequelize.query(`DELETE FROM imd_rooms WHERE organization_id = :org AND design_id = :id`, { replacements: { org, id }, transaction: t });
    for (const [ri, r] of w.rooms.entries()) {
      const [room] = await select<{ id: string }>(
        `INSERT INTO imd_rooms (organization_id, design_id, name, room_type, length_mm, width_mm, height_mm, notes, sort_order)
         VALUES (:org, :id, :name, :room_type, :length_mm, :width_mm, :height_mm, :notes, :sort) RETURNING id`,
        { org, id, ...r, items: undefined, sort: ri },
        t
      );
      for (const [ii, it] of r.items.entries()) {
        await sequelize.query(
          `INSERT INTO imd_room_items (organization_id, design_id, room_id, catalog_item_id, name, width_mm, height_mm, depth_mm, qty, materials, rate_override, discount_percent, gst_percent, notes, sort_order, options)
           VALUES (:org, :id, :room, :catalog_item_id, :name, :width_mm, :height_mm, :depth_mm, :qty, :materials::jsonb, :rate_override, :discount_percent, :gst_percent, :notes, :sort, :options::jsonb)`,
          { replacements: { org, id, room: room.id, ...it, materials: JSON.stringify(it.materials), options: JSON.stringify(it.options), sort: ii }, transaction: t }
        );
      }
    }
    if (body.plan !== undefined) await savePlan(org, id, body.plan, t);
  });
}

export async function setDesignStatus(id: string, status: DesignStatus): Promise<void> {
  const org = await sqlOrgId('imd design status');
  await sequelize.query(`UPDATE imd_designs SET status = :status, updated_at = now() WHERE organization_id = :org AND id = :id`, { replacements: { org, id, status } });
}

export async function deleteDesign(id: string): Promise<void> {
  const org = await sqlOrgId('imd design delete');
  await sequelize.query(`UPDATE imd_designs SET deleted_at = now() WHERE organization_id = :org AND id = :id`, { replacements: { org, id } });
}

/** Server-side authoritative price of a design as stored; `withLevels` adds Good / Better / Best when its items have them. */
export async function priceStoredDesign(design: DesignRecord, withLevels = false): Promise<Boq> {
  const [items, materials, lists] = await Promise.all([listItems({ includeInactive: true }), listMaterials({ includeInactive: true }), listPriceLists()]);
  const byId = new Map(items.map((i) => [i.id, i]));
  const rows: PricingRoomItem[] = design.rooms.flatMap((r) =>
    r.items.map((i) => ({
      id: i.id,
      room: r.name,
      name: i.name,
      catalogItem: i.catalog_item_id ? byId.get(i.catalog_item_id) ?? null : null,
      width_mm: i.width_mm, height_mm: i.height_mm, depth_mm: i.depth_mm,
      qty: i.qty,
      materials: i.materials,
      rate_override: i.rate_override,
      discount_percent: i.discount_percent,
      gst_percent: i.gst_percent,
      options: i.options
    }))
  );
  const price = (r: PricingRoomItem[]) => priceDesign(r, materials, design.settings, overridesFrom(lists, design.price_list_id));
  const levels = withLevels ? compareLevels(rows, price) : null;
  return { ...price(rows), ...(levels && { levels }) };
}

export async function listVersions(designId: string): Promise<DesignVersion[]> {
  const org = await sqlOrgId('imd versions list');
  const rows = await select<Record<string, unknown>>(
    `SELECT v.id, v.version_no, v.label, v.totals, v.quotation_id, v.created_at, COALESCE(NULLIF(u.name, ''), u.username, '') AS created_by_name
       FROM imd_design_versions v LEFT JOIN users u ON u.id = v.created_by
      WHERE v.organization_id = :org AND v.design_id = :designId ORDER BY v.version_no DESC`,
    { org, designId }
  );
  return rows.map((r) => ({
    id: r.id as string,
    version_no: Number(r.version_no),
    label: (r.label as string) || '',
    totals: r.totals as Boq['totals'],
    quotation_id: (r.quotation_id as string) || null,
    created_by_name: (r.created_by_name as string) || '',
    created_at: iso(r.created_at)
  }));
}

/** Freeze the current design and its BOQ as the next version. */
export async function createVersion(designId: string, label: string, userId: string, withLevels = false): Promise<DesignVersion> {
  const org = await sqlOrgId('imd version create');
  const design = await getDesign(designId);
  if (!design) throw new ImdError('Design not found.');
  if (!design.rooms.some((r) => r.items.length)) throw new ImdError('Add at least one item before saving a version.');
  const boq = await priceStoredDesign(design, withLevels);
  const id = await sequelize.transaction(async (t) => {
    const [d] = await select<{ current_version: number }>(`SELECT current_version FROM imd_designs WHERE organization_id = :org AND id = :designId FOR UPDATE`, { org, designId }, t);
    const no = Number(d.current_version) + 1;
    const [v] = await select<{ id: string }>(
      `INSERT INTO imd_design_versions (organization_id, design_id, version_no, label, snapshot, boq, totals, created_by)
       VALUES (:org, :designId, :no, :label, :snapshot::jsonb, :boq::jsonb, :totals::jsonb, :userId) RETURNING id`,
      { org, designId, no, label: label.trim().slice(0, 200) || `Version ${no}`, snapshot: JSON.stringify(design), boq: JSON.stringify(boq), totals: JSON.stringify(boq.totals), userId },
      t
    );
    await select(`UPDATE imd_designs SET current_version = :no, status = CASE WHEN status = 'draft' THEN 'ready' ELSE status END, updated_at = now() WHERE organization_id = :org AND id = :designId RETURNING id`, { org, designId, no }, t);
    return v.id;
  });
  return (await listVersions(designId)).find((v) => v.id === id)!;
}

/** A version with its frozen BOQ (latest when versionId is omitted). */
export async function getVersion(designId: string, versionId?: string | null): Promise<(DesignVersion & { boq: Boq }) | null> {
  const org = await sqlOrgId('imd version get');
  const [r] = await select<Record<string, unknown>>(
    `SELECT v.*, '' AS created_by_name FROM imd_design_versions v
      WHERE v.organization_id = :org AND v.design_id = :designId ${versionId ? 'AND v.id = :versionId' : ''}
      ORDER BY v.version_no DESC LIMIT 1`,
    { org, designId, versionId: versionId ?? null }
  );
  if (!r) return null;
  return {
    id: r.id as string, version_no: Number(r.version_no), label: (r.label as string) || '', totals: r.totals as Boq['totals'],
    quotation_id: (r.quotation_id as string) || null, created_by_name: '', created_at: iso(r.created_at), boq: r.boq as Boq
  };
}

export class VersionAlreadyQuotedError extends Error {}

/**
 * Row-locks the version for the rest of the transaction and refuses if it is
 * already quoted. Concurrent callers queue on the lock, so only the first
 * one ever draws a quotation number.
 */
export async function lockVersionForQuote(designId: string, versionId: string, transaction: Transaction): Promise<void> {
  const org = await sqlOrgId('imd version lock');
  const [row] = await select<{ quotation_id: string | null }>(
    `SELECT quotation_id FROM imd_design_versions WHERE organization_id = :org AND id = :versionId AND design_id = :designId FOR UPDATE`,
    { org, versionId, designId },
    transaction
  );
  if (!row) throw new ImdError('Version not found.');
  if (row.quotation_id) throw new VersionAlreadyQuotedError('already quoted');
}

/** Links the quotation to the (locked) version and marks the design quoted. */
export async function linkVersionQuotation(designId: string, versionId: string, quotationId: string, transaction: Transaction): Promise<void> {
  const org = await sqlOrgId('imd version quote');
  const claimed = await select<{ id: string }>(`UPDATE imd_design_versions SET quotation_id = :quotationId WHERE organization_id = :org AND id = :versionId AND design_id = :designId AND quotation_id IS NULL RETURNING id`, { org, versionId, designId, quotationId }, transaction);
  if (!claimed[0]) throw new VersionAlreadyQuotedError('already quoted');
  await select(`UPDATE imd_designs SET status = CASE WHEN status IN ('approved','cancelled') THEN status ELSE 'quoted' END, updated_at = now() WHERE organization_id = :org AND id = :designId RETURNING id`, { org, designId }, transaction);
}

export interface DesignFollowUp {
  id: string;
  name: string;
  client: string;
  status: 'changes_requested' | 'shared' | 'quoted';
  since: string;
  daysSince: number;
  note: string;
}

/**
 * Follow-up Sheet rows for one designer: designs the client sent back for
 * changes, and shared versions with no client response for `afterDays`+.
 */
export async function listDesignFollowUps(userId: string, now = new Date(), afterDays = 3): Promise<DesignFollowUp[]> {
  const org = await sqlOrgId('imd follow-ups');
  const rows = await select<Record<string, unknown>>(
    `SELECT d.id, d.name, d.status, p.client_name, p.company,
            s.created_at AS shared_at, s.responded_at, s.response_note
       FROM imd_designs d
       JOIN projects p ON p.id = d.project_id
       LEFT JOIN LATERAL (
         SELECT created_at, responded_at, response_note FROM imd_share_links
          WHERE organization_id = :org AND design_id = d.id AND revoked_at IS NULL
          ORDER BY created_at DESC LIMIT 1
       ) s ON true
      WHERE d.organization_id = :org AND d.deleted_at IS NULL AND d.created_by = :userId
        AND d.status IN ('changes_requested', 'shared', 'quoted')
        AND p.status NOT IN ('won', 'lost')`,
    { org, userId }
  );
  const DAY = 24 * 60 * 60 * 1000;
  return rows
    .map((r) => {
      const status = r.status as DesignFollowUp['status'];
      const anchor = (status === 'changes_requested' ? r.responded_at : r.shared_at) as Date | string | null;
      const since = anchor ? new Date(anchor) : null;
      return {
        id: r.id as string,
        name: r.name as string,
        client: [(r.client_name as string) || '', (r.company as string) || ''].filter(Boolean).join(' · '),
        status,
        since: since ? since.toISOString().slice(0, 10) : '',
        daysSince: since ? Math.max(0, Math.floor((now.getTime() - since.getTime()) / DAY)) : 0,
        note: status === 'changes_requested' ? String(r.response_note || '') : ''
      };
    })
    .filter((d, i) => d.status === 'changes_requested' || (!!d.since && !rows[i].responded_at && d.daysSince >= afterDays))
    .sort((a, b) => b.daysSince - a.daysSince);
}
