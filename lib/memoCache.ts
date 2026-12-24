import { getTenantContext } from './tenant/context';
import { missingOrgFallback } from './tenant/configOrg';
import { requestOrgId } from './tenant/requestOrg';

// Tiny in-process TTL cache for read-heavy, rarely-written reference data
// (roles, departments, module config, app settings) — safe here specifically
// because this app runs as a single persistent Node process (output:
// 'standalone' on Hostinger, see next.config.ts), not serverless functions,
// so a module-level Map genuinely persists across requests instead of being
// pointless per-invocation state. Never use this for anything security- or
// workflow-state-sensitive (a user's active/inactive status, approval
// status, permissions computed per-request) — only for slow-changing
// lookup tables that already go through an explicit invalidate() on every
// write path, so staleness is bounded by both the TTL and the write path,
// not just the TTL alone.
//
// Everything cached here is per ORGANIZATION (roles, departments, module
// config, settings all belong to one org), so every key is stored as
// "<orgId>::<key>" — one org can never be served another's cached rows.
// invalidateCache(key) clears that key for every organization: writes are
// rare, and over-invalidating is always safe.
const store = new Map<string, { value: unknown; expiresAt: number }>();

const SEP = '::';

async function scopedKey(key: string): Promise<string> {
  const ctx = getTenantContext();
  // No organization known: never key under NANTA silently, or a caller with no
  // context would get NANTA's cached rows without a query ever being checked.
  // missingOrgFallback logs (observe) or throws (enforce).
  const org = ctx?.unscoped ? 'unscoped' : ctx?.orgId || (await requestOrgId()) || missingOrgFallback('cache');
  return `${org}${SEP}${key}`;
}

// Loads in flight, per full key. When an entry expires, a page's parallel API
// calls (the dashboard fires 8) all missed at once and each reloaded the same
// table; now they share the one load already running.
const loading = new Map<string, Promise<unknown>>();
// Bumped by invalidateCache (per plain key, i.e. across organisations — over-
// invalidating is always safe): a load that started before a write must not
// store its (pre-write) result after the write invalidated the key.
const generation = new Map<string, number>();

export async function cached<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
  // Read before any await, so an invalidation that lands while the org key is
  // being resolved is still seen. Keyed by the plain key, like invalidateCache.
  const gen = generation.get(key) ?? 0;
  const fullKey = await scopedKey(key);
  const hit = store.get(fullKey);
  if (hit && hit.expiresAt > Date.now()) return hit.value as T;
  const running = loading.get(fullKey);
  if (running) return running as Promise<T>;
  const p: Promise<T> = loader().then((value) => {
    if ((generation.get(key) ?? 0) === gen) store.set(fullKey, { value, expiresAt: Date.now() + ttlMs });
    return value;
  });
  loading.set(fullKey, p);
  const clear = () => {
    if (loading.get(fullKey) === p) loading.delete(fullKey);
  };
  p.then(clear, clear);
  return p;
}

export function invalidateCache(key: string): void {
  const suffix = `${SEP}${key}`;
  for (const k of [...store.keys()]) if (k.endsWith(suffix)) store.delete(k);
  for (const k of [...loading.keys()]) if (k.endsWith(suffix)) loading.delete(k);
  generation.set(key, (generation.get(key) ?? 0) + 1);
}
