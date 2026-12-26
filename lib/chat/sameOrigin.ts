// CSRF guard for chat POST/DELETE routes.
//
// The app's existing convention is the SameSite=Lax session cookie
// (lib/auth.ts:34), which already keeps the cookie off cross-site POSTs. Chat
// routes add an explicit same-origin check on top, because they can spend
// money and read data on the user's behalf:
//   - Sec-Fetch-Site, when the browser sends it, must be 'same-origin';
//   - otherwise the Origin header must be present and its host must equal
//     the request's Host (or the proxy's X-Forwarded-Host).
// A request with neither header is refused.

export function isSameOriginRequest(headers: { get(name: string): string | null }): boolean {
  const site = headers.get('sec-fetch-site');
  if (site) return site === 'same-origin';
  const origin = headers.get('origin');
  if (!origin) return false;
  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  const hosts = [headers.get('x-forwarded-host'), headers.get('host')]
    .filter((h): h is string => !!h)
    .map((h) => h.split(',')[0].trim().toLowerCase());
  return hosts.includes(originHost);
}
