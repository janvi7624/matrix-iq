// Checkpoints of the Platform audit chain (docs/enterprise-saas-audit.md §19).
//
// The hash chain proves that no entry was edited and none removed from the
// middle, but not that entries were cut off the END: a shorter chain still
// verifies. A checkpoint ("<seq>:<hash>" of the newest entry) kept OUTSIDE
// the database closes that: a later check given the checkpoint fails if that
// entry is gone or different. Two copies are kept outside the database:
//   - the owner can save the one shown after Platform → Audit log → Check integrity;
//   - the server writes the head to its own log every day ("[audit-head] …"),
//     which lives with the host, not in Postgres.

const CHECKPOINT_RE = /^\s*(\d{1,18}):([0-9a-f]{64})\s*$/i;

export interface AuditCheckpoint {
  seq: number;
  hash: string;
}

/** "<seq>:<64 hex>" → checkpoint, or null when it isn't one. Pure. */
export function parseAuditCheckpoint(text: unknown): AuditCheckpoint | null {
  if (typeof text !== 'string') return null;
  const m = text.match(CHECKPOINT_RE);
  if (!m) return null;
  const seq = Number(m[1]);
  if (!Number.isSafeInteger(seq) || seq < 1) return null;
  return { seq, hash: m[2].toLowerCase() };
}

/** The text form of a checkpoint, for showing, copying and logging. Pure. */
export function formatAuditCheckpoint(head: AuditCheckpoint): string {
  return `${head.seq}:${head.hash}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_DELAY_MS = 60 * 1000;

declare global {
  var __nantaAuditHeadLog: { timer: ReturnType<typeof setTimeout> | null } | undefined;
}

/**
 * Writes the chain head to the server log a minute after start and then
 * daily. Once per process; never blocks start-up; a failure (e.g. the
 * migration not run yet) is logged and retried the next day.
 */
export function startAuditHeadLog(readHead: () => Promise<AuditCheckpoint | null>, log: (line: string) => void = console.log): void {
  const state = (globalThis.__nantaAuditHeadLog ??= { timer: null });
  if (state.timer) return;
  const tick = async () => {
    try {
      const head = await readHead();
      log(head ? `[audit-head] ${formatAuditCheckpoint(head)} at ${new Date().toISOString()}` : '[audit-head] no chained entries yet');
    } catch (err) {
      log(`[audit-head] could not read the audit chain head: ${(err as Error)?.message ?? 'unknown error'}`);
    }
    state.timer = setTimeout(tick, DAY_MS);
    state.timer.unref?.();
  };
  state.timer = setTimeout(tick, FIRST_DELAY_MS);
  state.timer.unref?.();
}

export function __stopAuditHeadLogForTests(): void {
  if (globalThis.__nantaAuditHeadLog?.timer) clearTimeout(globalThis.__nantaAuditHeadLog.timer);
  globalThis.__nantaAuditHeadLog = undefined;
}
