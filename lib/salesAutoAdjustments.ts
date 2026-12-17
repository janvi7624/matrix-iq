/**
 * Manual additions on top of the Sales daily report's auto cells. Stored in
 * the report header as `auto_adjustments`, each tied to a sales project, and
 * re-applied after every auto recompute so they are never wiped.
 */
export const AUTO_ADJ_KEY = 'auto_adjustments';
const MAX_ADJ = 50;

export interface AutoAdjustment {
  measure: string;
  channel: string;
  projectId: string;
  projectName: string;
  count: number;
  note?: string;
}

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

export function sanitizeAutoAdjustments(raw: unknown, autoMeasures: string[], channels: string[]): AutoAdjustment[] {
  if (!Array.isArray(raw)) return [];
  const out: AutoAdjustment[] = [];
  for (const item of raw.slice(0, MAX_ADJ)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const measure = str(r.measure, 200);
    const channel = str(r.channel, 200);
    const projectId = str(r.projectId, 100);
    const count = Math.floor(Number(r.count));
    if (!autoMeasures.includes(measure) || !channels.includes(channel) || !projectId) continue;
    if (!Number.isFinite(count) || count < 1 || count > 999) continue;
    const note = str(r.note, 200);
    out.push({ measure, channel, projectId, projectName: str(r.projectName, 200), count, ...(note ? { note } : {}) });
  }
  return out;
}

export function applyAutoAdjustments(
  matrix: Record<string, Record<string, number>>,
  adjustments: AutoAdjustment[]
): Record<string, Record<string, number>> {
  if (!adjustments.length) return matrix;
  const out: Record<string, Record<string, number>> = { ...matrix };
  for (const a of adjustments) {
    const row = { ...(out[a.measure] ?? {}) };
    row[a.channel] = (Number(row[a.channel]) || 0) + a.count;
    out[a.measure] = row;
  }
  return out;
}
