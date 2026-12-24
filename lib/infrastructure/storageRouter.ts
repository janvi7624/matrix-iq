import { listRoutedStorage, type StorageTarget } from './storageConfigStore';

// Where an organization's files live (docs/enterprise-saas-audit.md §13),
// for lib/fileStorage.ts. ORG_STORAGE_ROUTING off (the default): always null,
// and file storage behaves exactly as before — no lookup at all.
//
// On: a snapshot of every organization location that has received files,
// loaded from the control plane and refreshed every 30 s. A location is
// writable while active and read-only once disabled. Fail closed: if the
// snapshot has never loaded, file storage refuses (it can't know where an
// organization's files are) rather than writing to the wrong place.

export const STORAGE_SNAPSHOT_TTL_MS = 30_000;

export function orgStorageRoutingEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return ['1', 'on', 'true'].includes((env.ORG_STORAGE_ROUTING || '').trim().toLowerCase());
}

interface StorageRouterState {
  snapshot: Map<string, StorageTarget> | null;
  loadedAt: number;
  loading: Promise<void> | null;
  load: () => Promise<StorageTarget[]>;
}

declare global {
  var __nantaStorageRouter: StorageRouterState | undefined;
}

function state(): StorageRouterState {
  return (globalThis.__nantaStorageRouter ??= { snapshot: null, loadedAt: 0, loading: null, load: listRoutedStorage });
}

export function refreshStorageSnapshot(): Promise<void> {
  const s = state();
  if (s.loading) return s.loading;
  s.loading = (async () => {
    try {
      const targets = await s.load();
      s.snapshot = new Map(targets.map((t) => [t.orgId, t]));
      s.loadedAt = Date.now();
    } finally {
      s.loading = null;
    }
  })();
  return s.loading;
}

/** This organization's own storage location, or null for the shared store. Throws when routing can't be determined. */
export async function orgStorageTarget(orgId: string): Promise<StorageTarget | null> {
  if (!orgStorageRoutingEnabled()) return null;
  const s = state();
  if (!s.snapshot) await refreshStorageSnapshot();
  else if (Date.now() - s.loadedAt > STORAGE_SNAPSHOT_TTL_MS) {
    refreshStorageSnapshot().catch((err) => console.warn('[storage-router] refresh failed; keeping the previous snapshot:', (err as Error)?.message));
  }
  return s.snapshot?.get(orgId) ?? null;
}

/** Test hook. */
export function __resetStorageRouterForTests(load: () => Promise<StorageTarget[]>): void {
  globalThis.__nantaStorageRouter = { snapshot: null, loadedAt: 0, loading: null, load };
}
