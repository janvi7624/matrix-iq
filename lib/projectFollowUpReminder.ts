// Pure planning for the deal follow-up reminder (lib/projectFollowUpReminderJob.ts)
// — no db import, so it is unit-tested directly.
//
// A deal is "due" when it is still open (Active or On Hold) and nothing has
// happened on it for IDLE_DAYS: no edit, no timeline entry, no note. It is
// reminded again every IDLE_DAYS while it stays untouched (day 7, 14, 21 …),
// never more often, and drops out the moment anyone updates it.

export const FOLLOW_UP_IDLE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface FollowUpCandidate {
  id: string;
  status: string;
  ownerId: string | null;
  /** Latest of updated_at / last timeline event / last note. */
  lastActivity: Date;
}

export interface DueDeal<T extends FollowUpCandidate> {
  project: T;
  idleDays: number;
}

export function idleDaysSince(lastActivity: Date, now: Date): number {
  return Math.floor((now.getTime() - lastActivity.getTime()) / DAY_MS);
}

/**
 * Deals to remind about, grouped by owner (the sales person). `remindedSince`
 * holds the ids already reminded within the last IDLE_DAYS, so a deal is
 * mailed at most once a week.
 */
export function planFollowUpReminders<T extends FollowUpCandidate>(
  projects: T[],
  remindedSince: Set<string>,
  now: Date
): Map<string, DueDeal<T>[]> {
  const byOwner = new Map<string, DueDeal<T>[]>();
  for (const project of projects) {
    if (project.status !== 'active' && project.status !== 'on_hold') continue;
    if (!project.ownerId) continue;
    const idleDays = idleDaysSince(project.lastActivity, now);
    if (idleDays < FOLLOW_UP_IDLE_DAYS) continue;
    if (remindedSince.has(project.id)) continue;
    const list = byOwner.get(project.ownerId) ?? [];
    list.push({ project, idleDays });
    byOwner.set(project.ownerId, list);
  }
  // Longest-idle first in each person's list.
  for (const list of byOwner.values()) list.sort((a, b) => b.idleDays - a.idleDays);
  return byOwner;
}

/** Latest of the given instants (nulls ignored); falls back to `fallback`. */
export function latestActivity(fallback: Date, ...instants: (Date | string | null | undefined)[]): Date {
  let best = fallback.getTime();
  for (const v of instants) {
    if (!v) continue;
    const t = new Date(v).getTime();
    if (Number.isFinite(t) && t > best) best = t;
  }
  return new Date(best);
}
