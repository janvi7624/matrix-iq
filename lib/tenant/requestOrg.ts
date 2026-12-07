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
  // Tokens issued before multi-organization support carry no orgId: NANTA's.
  return session.orgId || NANTA_ORG_ID;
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
