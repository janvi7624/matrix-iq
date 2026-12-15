// Per-HTTP-request memo. Keyed on Next's per-request cookie store (the same
// object for the whole request — see node_modules/next/dist/server/request/
// cookies.js CachedCookies, and lib/tenant/requestOrg.ts which relies on the
// same fact), so a value lives exactly as long as one request and is never
// shared with another. Outside a request (jobs, scripts, tests) it simply
// calls the loader.
//
// Use ONLY for lookups whose answer cannot change during a request, e.g. a
// username's user id. Do not memoise rows a request may itself update.

const memo = new WeakMap<object, Map<string, Promise<unknown>>>();

export async function requestMemo<T>(key: string, load: () => Promise<T>): Promise<T> {
  let store: object;
  try {
    const { cookies } = await import('next/headers');
    store = (await cookies()) as unknown as object;
  } catch {
    return load();
  }
  let m = memo.get(store);
  if (!m) {
    m = new Map();
    memo.set(store, m);
  }
  const hit = m.get(key);
  if (hit) return hit as Promise<T>;
  const p = load();
  m.set(key, p);
  // A failed lookup is not remembered — the next caller retries.
  p.catch(() => {
    if (m.get(key) === p) m.delete(key);
  });
  return p;
}
