import { getTenantContext, type TenantContext } from '../tenant/context';
import { sharedBundle, type ModelBundle } from './controlPlane';
import { trustedRequestOrgId } from './requestOrgHeader';
import { DatabaseUnavailableError, PoolRegistry } from './poolRegistry';
import { listActiveTargets, type DatabaseTarget } from './databaseConfigStore';
import { schemaIsCurrent } from './schemaVersion';
import { createDedicatedBundle, type DedicatedHandle } from './dedicatedBundle';

// Which database the current unit of work uses (docs/enterprise-saas-audit.md
// §4.2). lib/db.ts's `db` and `sequelize` resolve through resolveBundle() on
// every access when DEDICATED_DATABASES is on.
//
// Organization, in order:
//   1. runUnscoped                → the shared database (control plane /
//                                   deliberate cross-organization work)
//   2. runAsOrg(orgId)            → that organization (jobs, scripts)
//   3. the request's verified org → set by proxy.ts, signed
//   4. none                       → the shared database
// An organization is routed to its own database only when its configuration
// is ACTIVE (status set by the Phase 6 cut-over). Everything else — no row,
// mode shared, draft/validated/ready/disabled/error — uses the shared
// database, exactly as before.
//
// Fail closed: with the flag on, an organization-resolved access before the
// routing snapshot has loaded throws (it can't know which database is right),
// as does an active database whose schema is behind this build or whose
// circuit breaker is open. Nothing ever falls back from a dedicated database
// to the shared one.

export const SNAPSHOT_TTL_MS = 30_000;

export class RoutingNotReadyError extends Error {
  /** `reason`: why the last load failed, so the error line in the log says it. */
  constructor(reason?: string | null) {
    super(`Database routing is not ready yet. Try again in a moment.${reason ? ` Last load failed: ${reason}` : ''}`);
    this.name = 'RoutingNotReadyError';
  }
}

export function dedicatedDatabasesEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return ['1', 'on', 'true'].includes((env.DEDICATED_DATABASES || '').trim().toLowerCase());
}

export type RouteDecision =
  | { kind: 'shared' }
  | { kind: 'dedicated'; target: DatabaseTarget }
  | { kind: 'not-ready'; orgId: string }
  | { kind: 'schema-behind'; orgId: string };

/** The routing decision, pure. */
export function decideRoute(input: {
  enabled: boolean;
  context: TenantContext | undefined;
  requestOrgId: string | null;
  snapshot: Map<string, DatabaseTarget> | null;
}): RouteDecision {
  if (!input.enabled) return { kind: 'shared' };
  if (input.context?.unscoped) return { kind: 'shared' };
  const orgId = input.context?.orgId ?? input.requestOrgId;
  if (!orgId) return { kind: 'shared' };
  if (!input.snapshot) return { kind: 'not-ready', orgId };
  const target = input.snapshot.get(orgId);
  if (!target) return { kind: 'shared' };
  if (!schemaIsCurrent(target.schemaVersion)) return { kind: 'schema-behind', orgId };
  return { kind: 'dedicated', target };
}

interface RouterState {
  snapshot: Map<string, DatabaseTarget> | null;
  loadedAt: number;
  loading: Promise<void> | null;
  registry: PoolRegistry<DedicatedHandle, DatabaseTarget>;
  sweeper: ReturnType<typeof setInterval> | null;
  loadTargets: () => Promise<DatabaseTarget[]>;
  /** Why the last load failed (null once one succeeds). */
  lastError?: string | null;
}

/** A load that neither answers nor fails (a blocked port) gives up after this. */
export const SNAPSHOT_LOAD_TIMEOUT_MS = 15_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer from the shared database within ${ms / 1000} s (blocked port or firewall?)`)), ms);
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

declare global {
  var __nantaDbRouter: RouterState | undefined;
}

function newRegistry(factory = createDedicatedBundle): PoolRegistry<DedicatedHandle, DatabaseTarget> {
  return new PoolRegistry<DedicatedHandle, DatabaseTarget>({
    factory,
    connectionBudget: Number(process.env.DEDICATED_DB_CONNECTION_BUDGET) || 40,
    onClose: (orgId, reason, err) => {
      // Organization id and reason only — never connection details.
      if (err) console.warn(`[db-router] closing pool for ${orgId} (${reason}) failed:`, (err as Error)?.message);
    }
  });
}

function state(): RouterState {
  return (globalThis.__nantaDbRouter ??= {
    snapshot: null,
    loadedAt: 0,
    loading: null,
    registry: newRegistry(),
    sweeper: null,
    loadTargets: listActiveTargets
  });
}

/** Reloads the set of active dedicated databases from the control plane. */
export function refreshRoutingSnapshot(): Promise<void> {
  const s = state();
  if (s.loading) return s.loading;
  s.loading = (async () => {
    try {
      let targets: DatabaseTarget[];
      try {
        targets = await withTimeout(s.loadTargets(), SNAPSHOT_LOAD_TIMEOUT_MS);
      } catch (err) {
        s.lastError = (err as Error)?.message || String(err);
        throw err;
      }
      s.lastError = null;
      const next = new Map(targets.map((t) => [t.orgId, t]));
      s.snapshot = next;
      s.loadedAt = Date.now();
      s.registry.reconcile(next);
      if (!s.sweeper) {
        s.sweeper = setInterval(() => s.registry.sweepIdle(), 60_000);
        s.sweeper.unref?.();
      }
    } finally {
      s.loading = null;
    }
  })();
  return s.loading;
}

/**
 * Makes sure a snapshot exists (awaits the first load) and starts a
 * background refresh when it is older than SNAPSHOT_TTL_MS. A failed refresh
 * keeps the previous snapshot.
 */
export async function ensureRoutingSnapshot(): Promise<void> {
  if (!dedicatedDatabasesEnabled()) return;
  const s = state();
  if (!s.snapshot) {
    await refreshRoutingSnapshot();
    return;
  }
  if (Date.now() - s.loadedAt > SNAPSHOT_TTL_MS) {
    refreshRoutingSnapshot().catch((err) => console.warn('[db-router] snapshot refresh failed; keeping the previous one:', (err as Error)?.message));
  }
}

// Why the snapshot will not load (a missing table, a bad DATABASE_URL …): said
// at most once a minute, so a broken control plane is visible in the log
// instead of only as an endless RoutingNotReadyError.
let lastSnapshotFailureLog = 0;
function reportSnapshotFailure(err: unknown): void {
  const now = Date.now();
  if (now - lastSnapshotFailureLog < 60_000) return;
  lastSnapshotFailureLog = now;
  console.error('[db-router] routing snapshot failed to load:', (err as Error)?.message);
}

/** The model bundle the current unit of work must use. Synchronous; throws to fail closed. */
export function resolveBundle(): ModelBundle {
  const enabled = dedicatedDatabasesEnabled();
  if (!enabled) return sharedBundle();
  const s = state();
  const context = getTenantContext();
  const decision = decideRoute({
    enabled,
    context,
    // Only read the request header when the context does not already decide.
    requestOrgId: context?.unscoped || context?.orgId ? null : trustedRequestOrgId(),
    snapshot: s.snapshot
  });
  switch (decision.kind) {
    case 'shared':
      if (s.snapshot && Date.now() - s.loadedAt > SNAPSHOT_TTL_MS) void ensureRoutingSnapshot().catch(() => undefined);
      return sharedBundle();
    case 'not-ready':
      void ensureRoutingSnapshot().catch(reportSnapshotFailure);
      throw new RoutingNotReadyError(s.lastError);
    case 'schema-behind':
      throw new DatabaseUnavailableError(decision.orgId, "This organization's database needs a schema update before it can be used.");
    case 'dedicated':
      return s.registry.get(decision.target).bundle;
  }
}

/** Is this organization currently served by its own database? (false when routing is off or not loaded) */
export function isDedicatedOrg(orgId: string | null | undefined): boolean {
  if (!orgId || !dedicatedDatabasesEnabled()) return false;
  return !!state().snapshot?.has(orgId);
}

/**
 * Every organization currently served by its own database, with its bundle —
 * for Platform reads that span organizations (lib/infrastructure/
 * crossDatabase.ts). Empty when routing is off.
 */
export async function activeDedicatedBundles(): Promise<{ orgId: string; sequelize: ModelBundle['sequelize'] | null; error?: string }[]> {
  if (!dedicatedDatabasesEnabled()) return [];
  await ensureRoutingSnapshot();
  const s = state();
  const out: { orgId: string; sequelize: ModelBundle['sequelize'] | null; error?: string }[] = [];
  for (const target of s.snapshot?.values() ?? []) {
    if (!schemaIsCurrent(target.schemaVersion)) {
      out.push({ orgId: target.orgId, sequelize: null, error: 'schema behind this build' });
      continue;
    }
    try {
      out.push({ orgId: target.orgId, sequelize: s.registry.get(target).bundle.sequelize });
    } catch (error) {
      out.push({ orgId: target.orgId, sequelize: null, error: (error as Error)?.message ?? String(error) });
    }
  }
  return out;
}

/** Drops an organization's pool now (configuration changed / disabled). */
export function retireOrgPool(orgId: string, reason: string): void {
  globalThis.__nantaDbRouter?.registry.retire(orgId, reason);
}

/** Test hook: replace the target loader and the bundle factory, and reset state. */
export function __resetRouterForTests(options: { loadTargets?: () => Promise<DatabaseTarget[]>; factory?: typeof createDedicatedBundle } = {}): void {
  const old = globalThis.__nantaDbRouter;
  if (old?.sweeper) clearInterval(old.sweeper);
  void old?.registry.closeAll();
  globalThis.__nantaDbRouter = {
    snapshot: null,
    loadedAt: 0,
    loading: null,
    registry: newRegistry(options.factory),
    sweeper: null,
    loadTargets: options.loadTargets ?? listActiveTargets
  };
}
