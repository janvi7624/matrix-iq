import type { ResolvedModule } from '../entitlementRules';

// The per-process cache of resolved entitlements, in its own module so both
// the entitlement store and the plan store (plan / billing / add-on changes)
// can drop entries without importing each other. One copy per process, like
// the tenant context, because Next may load this module more than once.

declare global {
  var __mxEntitlementCache: Map<string, { at: number; resolved: Map<string, ResolvedModule> }> | undefined;
}

export const entitlementCache = (globalThis.__mxEntitlementCache ??= new Map());

/** Drops cached entitlements — one organization, or all (a plan or module change affects many). */
export function invalidateEntitlements(orgId?: string): void {
  if (orgId) entitlementCache.delete(orgId);
  else entitlementCache.clear();
}
