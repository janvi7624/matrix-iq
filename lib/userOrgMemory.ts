// Remembers, for a minute, which organization a user belongs to.
//
// Every API request looked this up three or four times (the module gate, the
// session check, the query scoping), one after another, before doing any real
// work. The answer never changes for a user id: people are not moved between
// organizations. Only that fact is kept here. Whether the user is still
// active, signed out or has a new password is read from the database on every
// request, as before (lib/userStore.ts findUserStatusById).
//
// A lookup that found nothing or failed is never kept, so it is retried.

const TTL_MS = 60_000;
const MAX_ENTRIES = 5_000;

declare global {
  var __nantaUserOrgMemory: Map<string, { value: unknown; expiresAt: number }> | undefined;
}

// Process-wide: Next bundles routes separately, so module state is not always shared.
const store = (globalThis.__nantaUserOrgMemory ??= new Map());

export function recall<T>(key: string): T | null {
  const hit = store.get(key);
  if (!hit) return null;
  if (hit.expiresAt > Date.now()) return hit.value as T;
  store.delete(key);
  return null;
}

export function remember(key: string, value: unknown): void {
  if (value === null || value === undefined) return;
  if (store.size >= MAX_ENTRIES) store.clear();
  store.set(key, { value, expiresAt: Date.now() + TTL_MS });
}

/** Everything remembered about one user (keys end with the user id). */
export function forgetUser(userId: string): void {
  for (const key of [...store.keys()]) if (key.endsWith(`:${userId}`)) store.delete(key);
}

/** Test helper. */
export function clearUserOrgMemory(): void {
  store.clear();
}
