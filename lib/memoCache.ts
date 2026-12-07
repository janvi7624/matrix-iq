import { getTenantContext } from './tenant/context';
import { NANTA_ORG_ID } from './tenant/organizations';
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
  const org = ctx?.unscoped ? 'unscoped' : ctx?.orgId || (await requestOrgId()) || NANTA_ORG_ID;
  return `${org}${SEP}${key}`;
}

export async function cached<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
  const fullKey = await scopedKey(key);
  const hit = store.get(fullKey);
  if (hit && hit.expiresAt > Date.now()) return hit.value as T;
  const value = await loader();
  store.set(fullKey, { value, expiresAt: Date.now() + ttlMs });
  return value;
}

export function invalidateCache(key: string): void {
  const suffix = `${SEP}${key}`;
  for (const k of [...store.keys()]) if (k.endsWith(suffix)) store.delete(k);
}
