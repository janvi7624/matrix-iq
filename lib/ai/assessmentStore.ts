import { db } from '../db';

// lead_ai_assessments: writing one, and the invariant that keeps exactly one
// current per lead.

/**
 * Is there already a current assessment for this lead?
 *
 * Consulted only on the failure path in analyzeLead: a failed run must not
 * replace a previous successful analysis with an empty handoff shell.
 */
export async function hasCurrentAssessment(leadId: string): Promise<boolean> {
  const count = await db.LeadAiAssessment.count({
    where: { lead_id: leadId, is_current: true } as never
  });
  return (count as unknown as number) > 0;
}

/**
 * Write a new assessment and make it the current one.
 *
 * THE TRANSACTION IS THE POINT, not an optimisation.
 * lead_ai_assessments_current_uq is a partial unique index on (lead_id)
 * WHERE is_current AND deleted_at IS NULL. So the two statements below cannot
 * be reordered and cannot be separated:
 *
 *   - INSERT first, then clear, and the INSERT violates the index.
 *   - Clear first, then INSERT, outside a transaction, and a failed INSERT
 *     leaves the lead with NO current assessment at all — the panel shows
 *     nothing and the previous analysis is gone, which is worse than the
 *     failure it was trying to tolerate.
 *
 * Inside one transaction both are a single atomic swap: either the new row is
 * current, or the old one still is. The index enforces the invariant; this
 * function is how the store keeps its half of the bargain.
 */
export async function saveAssessment(input: Record<string, unknown>): Promise<string> {
  const leadId = input.lead_id as string;
  return db.sequelize.transaction(async (transaction) => {
    await db.LeadAiAssessment.update(
      { is_current: false } as never,
      { where: { lead_id: leadId, is_current: true } as never, transaction }
    );
    const row = await db.LeadAiAssessment.create({ ...input, is_current: true } as never, { transaction });
    return row.get('id') as string;
  });
}

/** The lead's current assessment, or null. */
export async function findCurrentAssessment(leadId: string) {
  const row = await db.LeadAiAssessment.findOne({
    where: { lead_id: leadId, is_current: true } as never
  });
  return row ? (row.get({ plain: true }) as Record<string, unknown>) : null;
}
