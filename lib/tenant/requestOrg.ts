import { NANTA_ORG_ID } from './organizations';
import { recall, remember } from '../userOrgMemory';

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
  const fromUser = await userOrganizationId(session.sub, session.orgId);
  if (fromUser) return fromUser;
  // No user row to go by (deleted user, or the lookup failed). Enforce mode
  // fails closed: no organization, so tenant queries refuse to run, rather
  // than trusting a token that may say NANTA for someone else. Off/observe
  // keep the old answer — the token's org, or NANTA for tokens issued before
  // multi-organization support.
  const { tenantScopingMode } = await import('./context');
  if (tenantScopingMode() === 'enforce') return null;
  return session.orgId || NANTA_ORG_ID;
}

/**
 * users.organization_id for one user, read without any org filter (it is what
 * tells us the org). null if unknown.
 *
 * `claimedOrgId` is the session token's organization. It only decides WHERE
 * to look: an organization served by its own database (lib/infrastructure/
 * databaseRouter.ts) keeps its users there, so the row is read from that
 * database, and must still name that organization — a token can't point a
 * user at another organization's data by claiming it.
 */
export async function userOrganizationId(userId: string, claimedOrgId?: string | null): Promise<string | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId || '')) return null;
  const { isDedicatedOrg, ensureRoutingSnapshot } = await import('../infrastructure/databaseRouter');
  // Which organizations have their own database. If that can't be loaded,
  // the org-resolved queries that follow refuse to run anyway (fail closed).
  await ensureRoutingSnapshot().catch(() => undefined);
  const dedicated = claimedOrgId && isDedicatedOrg(claimedOrgId) ? claimedOrgId : null;
  // Concurrent requests of one page share this lookup while it is in flight
  // (lib/inflight.ts), and a found answer is remembered for a minute
  // (lib/userOrgMemory.ts). The key names the database it was read from.
  const key = `userOrg:${dedicated ?? 'shared'}:${userId}`;
  const known = recall<string>(key);
  if (known) return known;
  const { coalesce } = await import('../inflight');
  return coalesce(key, async () => {
    const orgId = await loadUserOrganizationId(userId, dedicated);
    remember(key, orgId);
    return orgId;
  });
}

async function loadUserOrganizationId(userId: string, dedicatedOrgId: string | null): Promise<string | null> {
  const { tenantScopingMode, runUnscoped, runAsOrg } = await import('./context');
  if (tenantScopingMode() === 'off') return null;
  try {
    const { sequelize } = await import('../db');
    const query = () =>
      sequelize.query('SELECT organization_id FROM users WHERE id = :id LIMIT 1', { replacements: { id: userId }, type: 'SELECT' }) as Promise<
        { organization_id: string | null }[]
      >;
    if (dedicatedOrgId) {
      const rows = await runAsOrg(dedicatedOrgId, query);
      const orgId = rows[0]?.organization_id ?? null;
      return orgId === dedicatedOrgId ? orgId : null;
    }
    const rows = await runUnscoped(query);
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
