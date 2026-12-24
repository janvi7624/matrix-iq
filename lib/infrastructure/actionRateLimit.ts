// The sliding-window limit on organization-initiated infrastructure actions
// (connection tests, verification, new requests). Each one makes NANTA's
// server open a network connection or raise work for the team, so an
// organization may not run them in a loop (docs/enterprise-saas-audit.md §15).
// Counted in lib/platform/rateLimits.ts — in the database by default, shared by
// every app instance and kept across restarts (§20).

import { takeRateLimitSlots } from '../platform/rateLimits';

/** Takes one slot for `key`; false (and nothing taken) when `max` were already used in the last `windowMs`. */
export async function takeActionSlot(key: string, max: number, windowMs: number, now = Date.now()): Promise<boolean> {
  return (await takeRateLimitSlots([key], { max, windowMs }, now)) !== null;
}
