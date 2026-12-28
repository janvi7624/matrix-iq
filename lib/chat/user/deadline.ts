// One total time budget per reply: every round, tool and provider fallback
// shares it. The run lock (RUN_LOCK_SECONDS, lib/chat/runLock.ts) is longer,
// so a reply that used its whole budget can still save and release its lock.

export const REPLY_DEADLINE_MS = 60_000;

export interface Deadline {
  /** Aborts on timeout OR when the browser goes away. */
  signal: AbortSignal;
  remainingMs(): number;
  timedOut(): boolean;
  /** The browser disconnected or pressed Stop. */
  cancel(): void;
  /** Rejects as soon as the signal aborts, even if `work` never settles. */
  race<T>(work: Promise<T>): Promise<T>;
  clear(): void;
}

export function startDeadline(ms = REPLY_DEADLINE_MS): Deadline {
  const ctrl = new AbortController();
  const endsAt = Date.now() + ms;
  let timedOut = false;
  const timer = setTimeout(() => {
    if (!ctrl.signal.aborted) timedOut = true;
    ctrl.abort();
  }, ms);
  return {
    signal: ctrl.signal,
    remainingMs: () => Math.max(0, endsAt - Date.now()),
    timedOut: () => timedOut,
    cancel: () => ctrl.abort(),
    race: (work) =>
      new Promise((resolve, reject) => {
        const onAbort = () => reject(new Error('reply stopped'));
        if (ctrl.signal.aborted) onAbort();
        else ctrl.signal.addEventListener('abort', onAbort, { once: true });
        work.then(resolve, reject).finally(() => ctrl.signal.removeEventListener('abort', onAbort));
      }),
    clear: () => clearTimeout(timer)
  };
}
