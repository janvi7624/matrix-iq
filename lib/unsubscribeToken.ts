import { createHmac, timingSafeEqual } from 'node:crypto';

// Signed one-click unsubscribe links for bulk client mail. The token is an
// HMAC of the normalized address, so a link can only opt out the address it
// was sent to — nobody can unsubscribe an arbitrary client by editing the URL.
//
// The link also names the organization that sent the mail, inside the HMAC: the
// person clicking has no session, and opt-outs are kept per organization. Links
// sent before this have no organization and belong to NANTA.
//
// Keyed on UNSUBSCRIBE_SECRET, falling back to ADMIN_SESSION_SECRET (always
// set on a working deployment). With neither set, signing returns '' and
// verification always fails — closed, not open.

function secret(): string {
  return process.env.UNSUBSCRIBE_SECRET || process.env.ADMIN_SESSION_SECRET || '';
}

export function signUnsubscribe(email: string, key: string = secret(), orgId = ''): string {
  if (!key) return '';
  return createHmac('sha256', key).update(`unsubscribe:${email.trim().toLowerCase()}${orgId ? `:${orgId}` : ''}`).digest('base64url');
}

export function verifyUnsubscribe(email: string, token: string, key: string = secret(), orgId = ''): boolean {
  if (!key || !email || !token) return false;
  const expected = Buffer.from(signUnsubscribe(email, key, orgId));
  const supplied = Buffer.from(token);
  if (expected.length !== supplied.length) return false;
  return timingSafeEqual(expected, supplied);
}

export function buildUnsubscribeUrl(appUrl: string, email: string, orgId = ''): string {
  const token = signUnsubscribe(email, undefined, orgId);
  if (!appUrl || !token) return '';
  const params = new URLSearchParams({ e: email.trim().toLowerCase(), t: token, ...(orgId ? { o: orgId } : {}) });
  return `${appUrl}/api/public/unsubscribe?${params.toString()}`;
}
