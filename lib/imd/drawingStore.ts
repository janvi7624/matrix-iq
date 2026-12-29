import { gunzipSync } from 'zlib';
import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../db';
import { sqlOrgId } from '../tenant/scoping';
import { ImdError } from './catalogStore';
import type { DxfUnit } from './dxf';
import { cleanPlan, type PlanEdits, type PlanPiece } from './plan';

// The CAD floor plan of a design (imd_design_drawings). An upload only becomes
// the design's drawing when the design is saved with it (savePlan, in the same
// transaction as the rooms). ISOLATION RULE: organization_id from sqlOrgId().

export interface DesignDrawing extends PlanEdits { id: string; fileName: string }

/** Compressed; a 25 MB DXF is usually 2 to 4 MB. */
export const MAX_DRAWING_BYTES = 10 * 1024 * 1024;
const MAX_DXF_BYTES = 26 * 1024 * 1024;

export async function getDrawing(designId: string): Promise<DesignDrawing | null> {
  const org = await sqlOrgId('imd drawing get');
  const [r] = (await sequelize.query(
    `SELECT id, file_name, unit, pieces, room_names FROM imd_design_drawings WHERE organization_id = :org AND design_id = :designId AND is_current`,
    { replacements: { org, designId }, type: QueryTypes.SELECT }
  )) as Record<string, unknown>[];
  return r ? { id: r.id as string, fileName: r.file_name as string, unit: r.unit as DxfUnit, pieces: r.pieces as PlanPiece[], roomNames: r.room_names as Record<string, string> } : null;
}

/** The uploaded file, gzipped. */
export async function getDrawingSource(designId: string): Promise<Buffer | null> {
  const org = await sqlOrgId('imd drawing source');
  const [r] = (await sequelize.query(
    `SELECT source FROM imd_design_drawings WHERE organization_id = :org AND design_id = :designId AND is_current`,
    { replacements: { org, designId }, type: QueryTypes.SELECT }
  )) as { source: Buffer }[];
  return r?.source ?? null;
}

/** Is this a gzipped DXF of a sane size? Pure. */
export function isGzippedDxf(file: Buffer): boolean {
  if (!file.length || file.length > MAX_DRAWING_BYTES) return false;
  try {
    const raw = gunzipSync(file, { maxOutputLength: MAX_DXF_BYTES });
    // UTF-16 files have a zero after each letter.
    return raw.toString('latin1').replace(/\0/g, '').includes('SECTION');
  } catch {
    return false;
  }
}

export async function addDrawing(designId: string, fileName: string, file: Buffer, userId: string): Promise<string> {
  if (!isGzippedDxf(file)) throw new ImdError('This drawing could not be saved. It must be a DXF file of up to 25 MB.');
  const org = await sqlOrgId('imd drawing add');
  const [r] = (await sequelize.query(
    `INSERT INTO imd_design_drawings (organization_id, design_id, file_name, source, created_by)
     SELECT organization_id, id, $3, $4, $5 FROM imd_designs WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL AND status NOT IN ('approved', 'cancelled')
     RETURNING id`,
    { bind: [org, designId, fileName.trim().slice(0, 200) || 'Floor plan.dxf', file, userId], type: QueryTypes.SELECT }
  )) as { id: string }[];
  if (!r) throw new ImdError('This design can no longer be edited.');
  return r.id;
}

/** `raw` null removes the drawing. Runs inside the design's own save, after its row is locked. */
export async function savePlan(org: string, designId: string, raw: unknown, transaction: Transaction): Promise<void> {
  const plan = raw === null ? null : cleanPlan(raw);
  if (raw !== null && !plan) throw new ImdError('The drawing could not be saved. Reload the page and try again.');
  // The drawing being replaced goes; an upload from another open tab may still be on its way.
  await sequelize.query(
    `DELETE FROM imd_design_drawings WHERE organization_id = :org AND design_id = :designId
        AND id IS DISTINCT FROM CAST(:keep AS uuid) AND (is_current OR created_at < now() - interval '1 hour')`,
    { replacements: { org, designId, keep: plan?.drawingId ?? null }, transaction }
  );
  if (!plan) return;
  const [saved] = (await sequelize.query(
    `UPDATE imd_design_drawings SET unit = :unit, pieces = CAST(:pieces AS jsonb), room_names = CAST(:roomNames AS jsonb), is_current = true, updated_at = now()
      WHERE organization_id = :org AND design_id = :designId AND id = :id RETURNING id`,
    { replacements: { org, designId, id: plan.drawingId, unit: plan.unit, pieces: JSON.stringify(plan.pieces), roomNames: JSON.stringify(plan.roomNames) }, type: QueryTypes.SELECT, transaction }
  )) as { id: string }[];
  if (!saved) throw new ImdError('The drawing was changed by someone else. Reload the page and try again.');
}
