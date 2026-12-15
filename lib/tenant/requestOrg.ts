import { NANTA_ORG_ID } from './organizations';

// The organization of the CURRENT HTTP REQUEST, read from its session cookie
// through Next's own per-request storage (next/headers). This is how queries
// in API routes and server-rendered pages find their organization without any
// per-route wiring: an AsyncLocalStorage value set inside an awaited helper
// (e.g. getViewerContext) is not visible to the caller after the await, but
// Next's request store is set before the handler runs and covers all of it.
//
// Returns null outside a request (jobs, scripts, tests) — those use runAsOrg.
// Cached per request: the token is verified once, not per query.

const cache = new WeakMap<object, Promise<string | null>>();

async function resolve(store: { get(name: string): { value: string } | undefined }): Promise<string | null> {
  const { SESSION_COOKIE, verifySessionToken } = await import('../auth');
  const session = await verifySessionToken(store.get(SESSION_COOKIE)?.value);
  if (!session) return null;
  // The user's own row decides, not the token: a token can say NANTA for
  // someone in another organization (issued before multi-organization
  // support, or while scoping was off, when every user read as NANTA's), and
  // trusting it showed that person NANTA's records. One primary-key lookup,
  // once per request (cached below).
  const fromUser = await userOrganizationId(session.sub);
  // Tokens issued before multi-organization support carry no orgId: NANTA's.
  return fromUser || session.orgId || NANTA_ORG_ID;
}

/** users.organization_id for one user, read without any org filter (it is what tells us the org). null if unknown. */
export async function userOrganizationId(userId: string): Promise<string | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId || '')) return null;
  // Concurrent requests of one page share this lookup while it is in flight
  // (lib/inflight.ts) — nothing is kept after it settles.
  const { coalesce } = await import('../inflight');
  return coalesce(`userOrg:${userId}`, () => loadUserOrganizationId(userId));
}

async function loadUserOrganizationId(userId: string): Promise<string | null> {
  const { tenantScopingMode, runUnscoped } = await import('./context');
  if (tenantScopingMode() === 'off') return null;
  try {
    const { sequelize } = await import('../db');
    const rows = (await runUnscoped(() =>
      sequelize.query('SELECT organization_id FROM users WHERE id = :id LIMIT 1', { replacements: { id: userId }, type: 'SELECT' })
    )) as { organization_id: string | null }[];
    return rows[0]?.organization_id ?? null;
  } catch {
    return null;
  }
}

export async function requestOrgId(): Promise<string | null> {
  let store: { get(name: string): { value: string } | undefined };
  try {
    const { cookies } = await import('next/headers');
    store = (await cookies()) as unknown as typeof store;
  } catch {
    return null; // not inside a request
  }
  let pending = cache.get(store);
  if (!pending) {
    pending = resolve(store).catch(() => null);
    cache.set(store, pending);
  }
  return pending;
}
