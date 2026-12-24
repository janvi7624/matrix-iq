import { getTenantContext } from '../tenant/context';
import { controlPlaneSelect } from './controlPlane';
import { trustedRequestOrgId } from './requestOrgHeader';

// Organization write locks (docs/enterprise-saas-audit.md §14):
//   migrating        — its data is being copied, verified or rolled back:
//                      no writes for it in ANY database.
//   source_retained  — after cut-over, its old rows in the SHARED database
//                      are kept read-only for the rollback window.
//
// Enforced on the connection itself: every database's `sequelize.query` (the
// single path model calls and raw SQL both go through) is wrapped, so a write
// whose organization is locked is refused before it is sent. Reads are never
// blocked. Deliberate cross-organization work (runUnscoped — the copier, the
// Platform) is not blocked; it is control-plane code.

export type LockKind = 'migrating' | 'source_retained';

export class OrgWriteLockedError extends Error {
  readonly status = 423;
  constructor(message = "This organization's data is being moved to a new database. Changes can't be saved for a few minutes — please try again shortly.") {
    super(message);
    this.name = 'OrgWriteLockedError';
  }
}

export const LOCK_SNAPSHOT_TTL_MS = 3_000;
/** How long the copier waits after taking a lock, so every server process has seen it. */
export const LOCK_GRACE_MS = 2 * LOCK_SNAPSHOT_TTL_MS + 2_000;

const WRITE_TYPES = new Set(['INSERT', 'UPDATE', 'BULKUPDATE', 'BULKDELETE', 'DELETE', 'UPSERT']);
const WRITE_SQL = /^(INSERT|UPDATE|DELETE|MERGE|TRUNCATE|ALTER|DROP|CREATE|GRANT|REVOKE|COPY|COMMENT|REINDEX|VACUUM)\b/i;
const WITH_WRITE = /^WITH\b[\s\S]*\b(INSERT\s+INTO|UPDATE\s+\S+\s+SET|DELETE\s+FROM|MERGE\s+INTO)\b/i;

function stripLeading(sql: string): string {
  let s = sql.trimStart();
  for (;;) {
    if (s.startsWith('--')) s = s.slice(s.indexOf('\n') === -1 ? s.length : s.indexOf('\n') + 1).trimStart();
    else if (s.startsWith('/*')) s = s.slice(s.indexOf('*/') === -1 ? s.length : s.indexOf('*/') + 2).trimStart();
    else if (s.startsWith('(')) s = s.slice(1).trimStart();
    else return s;
  }
}

/** Does this statement change data or schema? Pure. */
export function isWriteStatement(sql: unknown, type?: unknown): boolean {
  if (typeof type === 'string' && WRITE_TYPES.has(type.toUpperCase())) return true;
  const text = typeof sql === 'string' ? sql : sql && typeof sql === 'object' && typeof (sql as { query?: unknown }).query === 'string' ? (sql as { query: string }).query : '';
  const s = stripLeading(text);
  return WRITE_SQL.test(s) || WITH_WRITE.test(s);
}

/** Is a write for `orgId` refused on this database? Pure. */
export function writeRefused(kind: LockKind | undefined, onShared: boolean): boolean {
  if (!kind) return false;
  return kind === 'migrating' || onShared;
}

interface LockState {
  locks: Map<string, LockKind> | null;
  loadedAt: number;
  loading: Promise<void> | null;
  load: () => Promise<{ organization_id: string; kind: LockKind }[]>;
}

declare global {
  var __nantaWriteLocks: LockState | undefined;
}

async function loadLocks(): Promise<{ organization_id: string; kind: LockKind }[]> {
  try {
    return await controlPlaneSelect<{ organization_id: string; kind: LockKind }>('SELECT organization_id, kind FROM organization_write_locks');
  } catch (error) {
    // Before the migration has run there are no locks to know about.
    if (/organization_write_locks"? does not exist/i.test(String((error as Error)?.message))) return [];
    throw error;
  }
}

function state(): LockState {
  return (globalThis.__nantaWriteLocks ??= { locks: null, loadedAt: 0, loading: null, load: loadLocks });
}

export function refreshWriteLocks(): Promise<void> {
  const s = state();
  if (s.loading) return s.loading;
  s.loading = (async () => {
    try {
      const rows = await s.load();
      s.locks = new Map(rows.map((r) => [r.organization_id, r.kind]));
      s.loadedAt = Date.now();
    } finally {
      s.loading = null;
    }
  })();
  return s.loading;
}

/** Applies a lock change made in this process immediately (other processes see it within LOCK_SNAPSHOT_TTL_MS). */
export function noteWriteLock(orgId: string, kind: LockKind | null): void {
  const s = state();
  if (!s.locks) return;
  if (kind) s.locks.set(orgId, kind);
  else s.locks.delete(orgId);
}

async function currentLocks(): Promise<Map<string, LockKind>> {
  const s = state();
  if (!s.locks) await refreshWriteLocks();
  else if (Date.now() - s.loadedAt > LOCK_SNAPSHOT_TTL_MS) {
    refreshWriteLocks().catch((err) => console.warn('[write-locks] refresh failed; keeping the previous set:', (err as Error)?.message));
  }
  return s.locks ?? new Map();
}

export async function orgWriteLock(orgId: string): Promise<LockKind | null> {
  return (await currentLocks()).get(orgId) ?? null;
}

/** Throws OrgWriteLockedError when this statement may not run now. */
export async function assertWriteAllowed(sql: unknown, options: { type?: unknown } | undefined, onShared: boolean): Promise<void> {
  if (!isWriteStatement(sql, options?.type)) return;
  const ctx = getTenantContext();
  if (ctx?.unscoped) return;
  const orgId = ctx?.orgId ?? trustedRequestOrgId();
  if (!orgId) return;
  let locks: Map<string, LockKind>;
  try {
    locks = await currentLocks();
  } catch (error) {
    console.error('[write-locks] lock state unavailable; refusing the write:', (error as Error)?.message);
    throw new OrgWriteLockedError('Changes cannot be saved right now. Please try again shortly.');
  }
  if (writeRefused(locks.get(orgId), onShared)) throw new OrgWriteLockedError();
}

interface Queryable {
  query: (...args: unknown[]) => Promise<unknown>;
}

/** Wraps one Sequelize instance's query(). Idempotent. */
export function installWriteGuard(sequelize: Queryable, onShared: boolean): void {
  const marked = sequelize as Queryable & { __writeGuard?: boolean };
  if (marked.__writeGuard) return;
  const original = sequelize.query.bind(sequelize);
  marked.query = async (...args: unknown[]) => {
    await assertWriteAllowed(args[0], args[1] as { type?: unknown } | undefined, onShared);
    return original(...args);
  };
  marked.__writeGuard = true;
}

/** Test hook. */
export function __resetWriteLocksForTests(load: LockState['load']): void {
  globalThis.__nantaWriteLocks = { locks: null, loadedAt: 0, loading: null, load };
}
