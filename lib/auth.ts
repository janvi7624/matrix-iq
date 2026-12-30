// Uses the Web Crypto API (globalThis.crypto.subtle) so this works whether the
// caller runs in the Node.js or Edge runtime (Next.js 16 Proxy defaults to Node,
// but this stays portable either way).
import { authSpan } from './perfAuth';
import type { NextRequest } from 'next/server';
import { UserRole } from './types';
import { SESSION_IDLE_MS } from './sessionTimeout';

export const SESSION_COOKIE = 'nanta_session';

// A session now dies two ways, and the enforcement for both is here rather
// than in the browser, where it could simply be ignored:
//
//  1. Idle. The signed token is only valid for SESSION_IDLE_MS, so a session
//     left untouched stops working — the server rejects it, whatever the page
//     does. An actively-used session is renewed well before that by
//     POST /api/auth/heartbeat, which the client fires on real interaction
//     (see components/SessionTimeoutWatcher.tsx); renewal deliberately is NOT
//     driven by requests, because a background poller — the notification bell
//     polls every 60s — would otherwise keep an abandoned screen signed in
//     forever.
//  2. Browser closed. The cookie is a session cookie (no Max-Age/Expires, see
//     sessionCookieOptions), so closing the browser discards it.
// The window itself lives in lib/sessionTimeout.ts, which has no imports, so
// the browser can share the number without bundling this file's signing code.
export { SESSION_IDLE_MS, SESSION_WARN_BEFORE_MS } from './sessionTimeout';

const SESSION_TTL_MS = SESSION_IDLE_MS;

// Every place that sets this cookie must set it the same way; a stray maxAge
// on one of them would quietly make that path's session outlive the browser.
export function sessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/'
    // No maxAge/expires on purpose — see (2) above.
  };
}

const encoder = new TextEncoder();

export interface SessionPayload {
  sub: string;
  /**
   * The organization this session belongs to (docs/platform-multi-tenancy-design.md).
   * Absent on tokens issued before multi-organization support: those are
   * NANTA's (lib/tenant/requestOrg.ts falls back to NANTA_ORG_ID).
   */
  orgId?: string;
  /** That organization's slug — proxy.ts checks it against the address (lib/tenant/hostSlug.ts). */
  orgSlug?: string;
  username: string;
  role: UserRole;
  exp: number;
  // True only for accounts created via bulk employee import until the
  // employee changes their temporary password — proxy.ts uses this to lock
  // the account to /change-password without a DB lookup on every request.
  mustChangePassword?: boolean;
  // Whether this role reaches /admin/* etc (Role Management's isPrivileged
  // flag), computed ONCE at login/token-reissue and baked into the signed
  // token rather than re-resolved from the DB on every request. proxy.ts
  // (Next's "Proxy"/middleware) cannot reliably load native DB drivers under
  // this app's Turbopack build — see the comment in proxy.ts — so this claim
  // is what lets it gate /admin/* without touching Sequelize. Trade-off: if
  // an admin flips a role's isPrivileged flag, an already-logged-in user of
  // that role only sees the change after their token is reissued (next
  // login, or their next password change) — same staleness class this app
  // already accepts for the `role` claim itself.
  isPrivileged: boolean;
  /**
   * May this account reach Partner Management despite not being privileged?
   *
   * Partner accounts are brought in by ordinary sales staff on the generic
   * 'user' role, but Partner Management lives under /admin/partners, which
   * proxy.ts gates on isPrivileged. Rather than making those people admins —
   * which would hand them User Management, Role Management and every other
   * /admin screen — this one claim opens exactly the partner routes.
   *
   * Resolved from AppConfig.partnerCreatorIds at login and baked into the
   * signed token, for the same reason isPrivileged is: proxy.ts cannot load
   * Sequelize. Same staleness trade-off too — somebody added to the list
   * sees it from their next login.
   */
  partnerCreator?: boolean;
  // Which external partner company this account belongs to, or undefined for
  // every internal employee. Baked into the signed token at login/reissue for
  // exactly the same reason isPrivileged is (see above): proxy.ts has to
  // decide whether a request may leave the /partner/* route area, and it
  // cannot load Sequelize to ask the database.
  //
  // What this claim is and is NOT:
  //   IS  — a route-area gate ("is this session confined to the portal").
  //   NOT — the authorization used to read partner data. Every partner route
  //         re-resolves the binding live through lib/partnerContext.ts, which
  //         also checks the partner company's current status, so suspending a
  //         partner takes effect on their next request instead of at their
  //         next login. The staleness this claim accepts is the same class
  //         already accepted for `role` and `isPrivileged`, and it is safe
  //         here only because nothing reads tenant data off it.
  partnerId?: string;
  /**
   * Server-side revocation hook, found missing in an attack pass: this token
   * scheme is otherwise 100% stateless, so neither logout nor a password
   * change could ever kill an already-issued token before its own expiry.
   *
   * Backed by users.sessionEpoch — a dedicated column (20261105100000
   * migration, confirmed applied), deliberately NOT a reuse of lastLoginAt:
   * lastLoginAt is re-stamped on every ordinary login for display purposes,
   * and an early version of this fix reused it as the epoch too, which
   * meant logging in from a second device silently killed the first
   * device's session. This column is bumped only by logout and password
   * change (see lib/userStore.ts's touchSessionEpoch) — never by login,
   * which only READS the current value to embed in the new token.
   *
   * lib/viewerContext.ts/app/api/auth/me re-check this claim against the
   * LIVE column value on every request; a mismatch means a later logout or
   * password change re-stamped it, so this token is deliberately dead. Both
   * of those actions still invalidate every token for the account at once,
   * not just the acting session — this app has no concept of distinguishing
   * one active session from another to revoke individually — but a plain
   * login from elsewhere no longer does.
   */
  sessionEpoch: number;
  /**
   * Does this account manage at least one department (Department.managerIds)?
   *
   * Opens exactly the User Management screen (lib/adminAreaAccess.ts) for
   * department heads who hold a non-privileged role — technical-manager, hr,
   * marketing… — without making them admins. Same reason and same staleness
   * trade-off as partnerCreator: proxy.ts cannot load Sequelize, so it is
   * resolved at login and baked in; someone newly made a department manager
   * gets it from their next login. It only opens the route area — the user
   * routes re-check the live department scope (lib/userAdminScope.ts).
   */
  departmentHead?: boolean;
}

function toBase64Url(bytes: ArrayBuffer): string {
  let binary = '';
  new Uint8Array(bytes).forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function getSigningKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function createSessionToken(user: {
  id: string;
  username: string;
  role: UserRole;
  mustChangePassword?: boolean;
  isPrivileged: boolean;
  partnerCreator?: boolean;
  departmentHead?: boolean;
  partnerId?: string | null;
  /** users.organization_id — omitted while only NANTA exists. */
  organizationId?: string | null;
  organizationSlug?: string | null;
  // The live users.sessionEpoch value (as epoch ms) at the moment of
  // issuance — see SessionPayload.sessionEpoch. Every caller of this
  // function must pass the value it just wrote/read from the DB, not a
  // freshly-computed Date.now(), or the token will immediately fail its own
  // revocation check.
  sessionEpoch: number;
}): Promise<string> {
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!secret) throw new Error('ADMIN_SESSION_SECRET is not configured');
  const payload: SessionPayload = {
    sub: user.id,
    username: user.username,
    role: user.role,
    exp: Date.now() + SESSION_TTL_MS,
    mustChangePassword: user.mustChangePassword || undefined,
    isPrivileged: user.isPrivileged,
    sessionEpoch: user.sessionEpoch,
    // Omitted entirely when false, so an ordinary token keeps the exact shape
    // this app already issued.
    partnerCreator: user.partnerCreator || undefined,
    departmentHead: user.departmentHead || undefined,
    // `|| undefined` so an internal account's token carries no partner key at
    // all, rather than an explicit null — keeps existing tokens and internal
    // ones byte-identical in shape to what this app already issued.
    partnerId: user.partnerId || undefined,
    orgId: user.organizationId || undefined,
    orgSlug: user.organizationSlug || undefined
  };
  const payloadJson = toBase64Url(encoder.encode(JSON.stringify(payload)).buffer as ArrayBuffer);
  const key = await getSigningKey(secret);
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payloadJson));
  return `${payloadJson}.${toBase64Url(signature)}`;
}

export async function verifySessionToken(token: string | undefined | null): Promise<SessionPayload | null> {
  if (!token) return null;
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!secret) return null;

  const [payloadJson, signature] = token.split('.');
  if (!payloadJson || !signature) return null;

  try {
    const key = await getSigningKey(secret);
    const signatureBytes = fromBase64Url(signature);
    const valid = await crypto.subtle.verify('HMAC', key, signatureBytes.buffer as ArrayBuffer, encoder.encode(payloadJson));
    if (!valid) return null;

    const payload: SessionPayload = JSON.parse(new TextDecoder().decode(fromBase64Url(payloadJson)));
    if (!payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

// Request gates: checks that need live data (module entitlements) but must
// run for EVERY authenticated API route — and this file must stay free of any
// database import, because proxy.ts loads it (see the header of proxy.ts).
// So the gate is registered from the database side instead: lib/db.ts
// registers it when it loads, which every route that touches data does
// before its handler runs. proxy.ts never loads lib/db.ts, so it never runs
// a gate. A gate returning false makes the request count as signed out.
export type RequestGate = (request: NextRequest, session: SessionPayload) => Promise<boolean>;

declare global {
  var __mxRequestGates: Map<string, RequestGate> | undefined;
}

/** Registers (or replaces) a named gate, once per process. */
export function registerRequestGate(name: string, gate: RequestGate): void {
  (globalThis.__mxRequestGates ??= new Map()).set(name, gate);
}

// Convenience for route handlers that need role-aware logic beyond what
// proxy.ts's coarse gating covers (e.g. "only superadmin may do X").
// Every authenticated API resolves its session here (getViewerContext too),
// so registered request gates apply to all of them.
export function getSessionFromRequest(...args: Parameters<typeof getSessionFromRequestUntimed>): ReturnType<typeof getSessionFromRequestUntimed> {
  return authSpan(() => getSessionFromRequestUntimed(...args));
}
async function getSessionFromRequestUntimed(request: NextRequest): Promise<SessionPayload | null> {
  const session = await verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value);
  if (!session) return null;
  const gates = globalThis.__mxRequestGates;
  if (gates) {
    for (const gate of gates.values()) {
      if (!(await gate(request, session))) return null;
    }
  }
  return session;
}

// Pure comparison — no DB access, safe for proxy.ts too if it's ever needed
// there — shared by every call site that resolves the LIVE sessionEpoch
// value (see SessionPayload.sessionEpoch) and needs to decide whether this
// token is still the current one or was revoked by a later logout/password
// change. `null`/`undefined` liveEpoch (an account that somehow has never
// recorded a login) or a token issued before this check existed (no
// sessionEpoch claim at all) both pass — there is nothing live to compare
// against, so there is nothing to revoke.
export function isSessionEpochCurrent(session: SessionPayload, liveEpochMs: number | null | undefined): boolean {
  if (session.sessionEpoch == null || liveEpochMs == null) return true;
  // Exact match, not a tolerance window: both sides read the SAME stored
  // value (the token embeds exactly what recordLogin/touchSessionEpoch just
  // wrote; the live side reads that same column back), so there is no
  // independent-clock drift to absorb. An early version of this used a 1s
  // tolerance "for driver rounding" and it masked a real revocation —
  // logging out immediately after login left the old and new epoch within
  // that window, so the just-logged-out token kept authenticating. Postgres
  // round-trips a JS Date through its timestamp column losing nothing at
  // millisecond precision, so exact equality is the correct check.
  return session.sessionEpoch === liveEpochMs;
}
