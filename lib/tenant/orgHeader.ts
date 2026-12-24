// The organization a request belongs to, handed from proxy.ts to the database
// router (docs/enterprise-saas-audit.md §4.2). No imports — proxy.ts loads it.
//
// proxy.ts verifies the session cookie, then REMOVES any client-sent copy of
// these headers and sets them from the verified session. The value is also
// signed (HMAC-SHA256, key ADMIN_SESSION_SECRET, its own purpose prefix so it
// can never be confused with a session token signature) because proxy.ts's
// matcher skips static-looking paths (*.png, *.css …): a client header on
// such a path reaches the route untouched, and only a valid signature — which
// a client cannot produce — makes the router trust it.

export const ORG_HEADER = 'x-matrixiq-org';
export const ORG_SIGNATURE_HEADER = 'x-matrixiq-org-sig';
export const ORG_HEADER_PURPOSE = 'matrixiq-org-header-v1:';

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Hex HMAC-SHA256 of the purpose-prefixed org id (Web Crypto: works in proxy.ts and in Node). */
export async function signOrgHeader(orgId: string, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(await crypto.subtle.sign('HMAC', key, encoder.encode(ORG_HEADER_PURPOSE + orgId)));
}

/**
 * Request headers with any client-supplied org headers removed and, when the
 * session has an organization and a secret is configured, the trusted pair set.
 */
export async function trustedOrgHeaders(source: Headers, orgId: string | null | undefined, secret: string | undefined): Promise<Headers> {
  const headers = new Headers(source);
  headers.delete(ORG_HEADER);
  headers.delete(ORG_SIGNATURE_HEADER);
  if (orgId && secret) {
    headers.set(ORG_HEADER, orgId);
    headers.set(ORG_SIGNATURE_HEADER, await signOrgHeader(orgId, secret));
  }
  return headers;
}
