import { invalidateCache } from '../../memoCache';

// "Re-check on every message" must not be answered from a stale cache.
// roleStore, departmentStore and moduleConfigStore each cache one list for
// 5 minutes (lib/roleStore.ts:116-117, lib/departmentStore.ts:12-13,
// lib/moduleConfigStore.ts:32,46), invalidated only by writes on THIS server
// instance. Before each chat message we drop those three entries so the
// permission helpers the tools reuse reload them from the database.
// The keys are asserted against the source files in tests/unit/chatUserRoute.test.ts.

export const ROLES_CACHE_KEY = 'roles:all';
export const DEPARTMENTS_CACHE_KEY = 'departments:all';
export const MODULES_CACHE_PREFIX = 'modules:';

export function refreshPermissionCaches(orgId: string): void {
  invalidateCache(ROLES_CACHE_KEY);
  invalidateCache(DEPARTMENTS_CACHE_KEY);
  invalidateCache(MODULES_CACHE_PREFIX + orgId);
}
