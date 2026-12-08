// Which organization an address belongs to (docs/platform-multi-tenancy-design.md
// D1): "<slug>.<PLATFORM_BASE_DOMAIN>". Pure and dependency-free so proxy.ts
// can use it too.
//
//   PLATFORM_BASE_DOMAIN=matrixiq.app     acme.matrixiq.app       -> "acme"
//   PLATFORM_BASE_DOMAIN=localhost:3000   acme.localhost:3000     -> "acme" (dev)
//   anything else (no base domain set, the base itself, NANTA's own
//   matrix-iq.nantatech.com, www., platform.)                     -> null
//
// null means "the default organization" (NANTA) until custom domains arrive.

export const RESERVED_SUBDOMAINS = new Set(['www', 'platform', 'app', 'api', 'admin', 'mail']);

export function platformBaseDomain(): string {
  return (process.env.PLATFORM_BASE_DOMAIN || '').trim().toLowerCase().replace(/^\.+/, '');
}

export function hostSlug(host: string | null | undefined, base = platformBaseDomain()): string | null {
  if (!host || !base) return null;
  const h = host.trim().toLowerCase();
  if (!h.endsWith(`.${base}`)) return null;
  const sub = h.slice(0, -(base.length + 1));
  if (!sub || sub.includes('.') || RESERVED_SUBDOMAINS.has(sub)) return null;
  return sub;
}

/** A valid organization slug: 3–40 chars, lowercase letters, digits, hyphens; not reserved. */
export function isValidOrgSlug(slug: string): boolean {
  return /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/.test(slug) && !RESERVED_SUBDOMAINS.has(slug);
}

/** Where an organization's people sign in. */
export function orgLoginUrl(slug: string): string {
  const base = platformBaseDomain();
  const appUrl = (process.env.APP_URL || '').replace(/\/+$/, '');
  if (!base || slug === 'nanta') return `${appUrl}/login`;
  // Local development (PLATFORM_BASE_DOMAIN=localhost:3000) has no TLS, even
  // when APP_URL points at the live https site.
  const protocol = appUrl.startsWith('http://') || /^localhost(:\d+)?$/.test(base) ? 'http' : 'https';
  return `${protocol}://${slug}.${base}/login`;
}
