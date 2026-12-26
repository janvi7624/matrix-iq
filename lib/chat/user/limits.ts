import { takeRateLimitSlots, type RateLimitTicket } from '../../platform/rateLimits';
import type { ChatSettings } from '../../ai/chatSettings';
import { RUN_LOCK_SECONDS } from '../runLock';

// Per-user limits: one running reply across ALL conversations, then messages
// per hour and per 24 hours. Counted in platform_rate_limit_hits, so every
// app instance shares them. The running-reply slot expires by itself after
// RUN_LOCK_SECONDS if a process dies while holding it.

const HOUR = 60 * 60 * 1000;

export type UserLimitResult =
  | { ok: true; /** The reply ended. */ done(): Promise<void>; /** The message was never accepted: give every slot back. */ undo(): Promise<void> }
  | { ok: false; code: 'busy' | 'hourly_limit' | 'daily_limit' };

export async function takeUserChatSlots(viewer: { orgId: string; userId: string }, chat: Pick<ChatSettings, 'userMessagesPerHour' | 'userMessagesPerDay'>): Promise<UserLimitResult> {
  const who = `${viewer.orgId}:${viewer.userId}`;
  const held: RateLimitTicket[] = [];
  const undo = async () => {
    await Promise.allSettled(held.map((t) => t.release()));
  };
  const steps = [
    { code: 'busy', key: `chat:run:${who}`, rule: { max: 1, windowMs: RUN_LOCK_SECONDS * 1000 } },
    { code: 'hourly_limit', key: `chat:hour:${who}`, rule: { max: chat.userMessagesPerHour, windowMs: HOUR } },
    { code: 'daily_limit', key: `chat:day:${who}`, rule: { max: chat.userMessagesPerDay, windowMs: 24 * HOUR } }
  ] as const;
  try {
    for (const s of steps) {
      const ticket = await takeRateLimitSlots([s.key], s.rule);
      if (!ticket) {
        await undo();
        return { ok: false, code: s.code };
      }
      held.push(ticket);
    }
  } catch (error) {
    await undo();
    throw error;
  }
  return { ok: true, done: () => held[0].release(), undo };
}
