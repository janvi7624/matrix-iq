import { Op } from 'sequelize';
import { db } from '../db';
import { retentionUntil } from './cost';
import type { AiRunRow } from './aiAccess';

// ai_runs: the lock, the lifecycle, the log, and the two sweeps.

const UNIQUE_VIOLATION = 'SequelizeUniqueConstraintError';

export interface ClaimInput {
  leadId: string;
  departmentId: string | null;
  triggeredById: string | null;
  retentionDays: number;
  now?: Date;
}

/**
 * Change B's lock. INSERT a 'pending' row, or lose the race.
 *
 * The lock is the row, not an application flag, because
 * ai_runs_lead_pending_uq makes the database the arbiter: two requests that
 * both pass a read-then-write check would both proceed, whereas two INSERTs
 * cannot both succeed. It also survives a process restart mid-call, which an
 * in-memory guard does not — that is the case the stale sweep below exists
 * for.
 *
 * A unique violation is the EXPECTED outcome of a double-click, not an error:
 * it returns claimed:false and the route answers 409. Any other error is a
 * real failure and propagates, because swallowing it would hand the caller a
 * silent "someone else is running" for what is actually a broken database.
 */
export async function claimRun(input: ClaimInput): Promise<{ claimed: boolean; runId: string | null }> {
  const now = input.now ?? new Date();
  try {
    const row = await db.AiRun.create({
      lead_id: input.leadId,
      purpose: 'lead_analysis',
      status: 'pending',
      department_id: input.departmentId,
      triggered_by_id: input.triggeredById,
      retention_until: retentionUntil(now, input.retentionDays)
    } as never);
    return { claimed: true, runId: row.get('id') as string };
  } catch (error) {
    if ((error as { name?: string }).name === UNIQUE_VIOLATION) {
      return { claimed: false, runId: null };
    }
    throw error;
  }
}

/** Write the terminal status and whatever is known about the call. */
export async function finishRun(runId: string, patch: Record<string, unknown>): Promise<void> {
  await db.AiRun.update(patch as never, { where: { id: runId } as never });
}

/**
 * Release locks held by runs that cannot still be running.
 *
 * Anything 'pending' and older than the route's own maxDuration has been
 * abandoned — the platform gave up on that request already. Rewritten to
 * 'timeout' rather than deleted, so the attempt stays visible in the log
 * instead of the lead simply appearing never to have been analysed.
 */
export async function sweepStaleRuns(cutoff: Date): Promise<number> {
  const [count] = await db.AiRun.update(
    {
      status: 'timeout',
      error_message: 'Abandoned mid-call; released by the stale-lock sweep.'
    } as never,
    { where: { status: 'pending', createdAt: { [Op.lt]: cutoff } } as never }
  );
  return count as unknown as number;
}

/**
 * Hard-delete runs past their retention stamp.
 *
 * A hard delete, and ai_runs is the one table here with no deleted_at: a
 * soft-deleted audit row still holding output_json and raw_prompt would
 * defeat the point of having a retention policy. lead_ai_assessments survives
 * because its ai_run_id is ON DELETE SET NULL — see the migration header.
 */
export async function purgeExpiredRuns(today: string): Promise<number> {
  return (await db.AiRun.destroy({
    where: { retention_until: { [Op.lt]: today } } as never
  })) as unknown as number;
}

export interface ListRunsQuery {
  departmentId?: string;
  status?: string;
  limit?: number;
}

const RUN_LOG_ATTRIBUTES = [
  'id',
  'lead_id',
  'department_id',
  'purpose',
  'provider',
  'model',
  'status',
  'prompt_tokens',
  'completion_tokens',
  'total_tokens',
  'cost_usd',
  'latency_ms',
  'attempts',
  'retrieval_mode',
  'usage_unknown',
  'error_message',
  'createdAt',
  'output_json'
];

/**
 * The admin run log.
 *
 * raw_prompt IS NOT IN THE ATTRIBUTE LIST, deliberately. redactRunForViewer
 * also strips it, but not selecting it means it never leaves Postgres in the
 * first place — two independent reasons the most sensitive column in this
 * schema cannot reach a response, rather than one.
 */
export async function listRuns(query: ListRunsQuery = {}): Promise<AiRunRow[]> {
  const where: Record<string, unknown> = {};
  if (query.departmentId) where.department_id = query.departmentId;
  if (query.status) where.status = query.status;

  const rows = await db.AiRun.findAll({
    where: where as never,
    attributes: RUN_LOG_ATTRIBUTES,
    order: [['createdAt', 'DESC']],
    limit: Math.min(Math.max(query.limit ?? 100, 1), 500)
  });

  return rows.map((row) => {
    const p = row.get({ plain: true }) as Record<string, unknown>;
    return {
      id: p.id as string,
      lead_id: (p.lead_id as string) ?? null,
      department_id: (p.department_id as string) ?? null,
      purpose: (p.purpose as string) ?? '',
      provider: (p.provider as string) ?? '',
      model: (p.model as string) ?? '',
      status: (p.status as string) ?? '',
      prompt_tokens: Number(p.prompt_tokens) || 0,
      completion_tokens: Number(p.completion_tokens) || 0,
      total_tokens: Number(p.total_tokens) || 0,
      // DECIMAL arrives as a string from node-postgres; left as-is here and
      // parsed where it is summed. See toNumber in lib/ai/cost.ts.
      cost_usd: (p.cost_usd as string) ?? '0',
      latency_ms: Number(p.latency_ms) || 0,
      attempts: Number(p.attempts) || 0,
      retrieval_mode: (p.retrieval_mode as string) ?? '',
      usage_unknown: Boolean(p.usage_unknown),
      error_message: (p.error_message as string) ?? '',
      created_at: p.createdAt instanceof Date ? p.createdAt.toISOString() : String(p.createdAt ?? ''),
      output_json: p.output_json
    };
  });
}
