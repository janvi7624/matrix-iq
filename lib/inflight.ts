// In-flight request coalescing: concurrent callers asking for the same key
// share ONE pending promise; the entry is removed the moment it settles.
//
// Why: a page fires several API calls at once (the dashboard fires 8), and
// each re-resolves the same viewer — user status, organisation, visibility
// scope — at the same instant. Over a remote database (~100 ms per round
// trip) those duplicate lookups add up. Coalescing collapses them into one.
//
// Why this and not a TTL cache: nothing is reused after the query finishes,
// so there is no staleness window. A deactivated user, a logout
// (sessionEpoch) or a role change is seen by the very next request, exactly
// as before — lib/memoCache.ts deliberately refuses to cache this kind of
// security-sensitive state, and this keeps that guarantee.
//
// Keys must include everything the result depends on (e.g. the organisation).

const pending = new Map<string, Promise<unknown>>();

export function coalesce<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = pending.get(key);
  if (hit) return hit as Promise<T>;
  const p = load().finally(() => {
    if (pending.get(key) === p) pending.delete(key);
  });
  pending.set(key, p);
  return p;
}

/** Test helper. */
export function inflightSize(): number {
  return pending.size;
}
