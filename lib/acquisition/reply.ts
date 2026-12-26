// AI Client Acquisition — a reply the salesperson logs by hand. Pure and
// client-safe. MatrixIQ never reads anyone's mailbox.

export const REPLY_OUTCOMES = ['interested', 'not_now', 'not_interested'] as const;
export type ReplyOutcome = (typeof REPLY_OUTCOMES)[number];

/** "Not now" pauses the drafted follow-ups for this long; the other two stop them. */
export const NOT_NOW_PAUSE_DAYS = 60;
export const MAX_REPLY_CHARS = 8000;

export const REPLY_LABEL: Record<ReplyOutcome, string> = {
  interested: 'Interested',
  not_now: 'Not now',
  not_interested: 'Not interested'
};

export interface LoggedReply {
  outcome: ReplyOutcome;
  at: string;
  by: string;
}

export function validateReply(raw: unknown): { ok: true; outcome: ReplyOutcome; text: string } | { ok: false; error: string } {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (!REPLY_OUTCOMES.includes(o.outcome as ReplyOutcome)) return { ok: false, error: 'Choose how they replied.' };
  // Postgres text cannot hold a NUL character, which pasted mail sometimes carries.
  const text = typeof o.text === 'string' ? o.text.replace(/\0/g, '').trim() : '';
  if (text.length > MAX_REPLY_CHARS) return { ok: false, error: `Keep the reply under ${MAX_REPLY_CHARS} characters.` };
  return { ok: true, outcome: o.outcome as ReplyOutcome, text };
}

/** Same rule as the SQL in prospectsDueFollowUp. */
export function followUpsHeld(reply: Pick<LoggedReply, 'outcome' | 'at'> | null, now = Date.now()): boolean {
  if (!reply) return false;
  return reply.outcome !== 'not_now' || now - new Date(reply.at).getTime() < NOT_NOW_PAUSE_DAYS * 86_400_000;
}
