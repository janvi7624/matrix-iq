import { randomUUID } from 'node:crypto';
import { Op } from 'sequelize';
import { db } from '../db';

// One running response per conversation (design §0.6, change A).
// acquire: set active_run_id/active_run_until only if the lock is free or expired.
// release: clear only WHERE active_run_id = this run's id, so an expired run
// can never release the lock a newer run now holds.

// Longer than one whole reply (REPLY_DEADLINE_MS, 60 s) plus saving it.
export const RUN_LOCK_SECONDS = 120;

export async function acquireRunLock(conversationId: string): Promise<string | null> {
  const runId = randomUUID();
  const now = new Date();
  const [affected] = await db.ChatConversation.update(
    { active_run_id: runId, active_run_until: new Date(now.getTime() + RUN_LOCK_SECONDS * 1000) } as never,
    { where: { id: conversationId, [Op.or]: [{ active_run_id: null }, { active_run_until: null }, { active_run_until: { [Op.lt]: now } }] } as never }
  );
  return affected === 1 ? runId : null;
}

export async function releaseRunLock(conversationId: string, runId: string): Promise<boolean> {
  const [affected] = await db.ChatConversation.update(
    { active_run_id: null, active_run_until: null } as never,
    { where: { id: conversationId, active_run_id: runId } as never }
  );
  return affected === 1;
}
