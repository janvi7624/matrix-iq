import type { NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { PLATFORM_COOKIE, platformMfaRequired, verifyPlatformToken, type PlatformRole } from './session';
import { findPlatformUserById } from './store';
import { takeRateLimitSlots, type RateLimitRule, type RateLimitTicket } from './rateLimits';

// The signed-in platform user, re-checked against the database on every call
// (a deactivated platform user loses access immediately, whatever their
// cookie says). proxy.ts already refused anything without a full session;
// this is the second check every platform page and API makes itself.

export interface PlatformViewer {
  id: string;
  email: string;
  name: string;
  role: PlatformRole;
  /** Two-factor is set up — needed for step-up confirmation (lib/platform/stepUp.ts). */
  mfaEnabled?: boolean;
  /** Sessions and step-ups issued before this (ms) are no longer valid. */
  sessionsRevokedAt?: number | null;
}

/** Was a token issued at `iat` (ms; none = 0) ended by a revocation at `revokedAt`? Pure. */
export function issuedBeforeRevocation(iat: number | undefined, revokedAt: string | Date | number | null | undefined): boolean {
  if (revokedAt === null || revokedAt === undefined) return false;
  const at = revokedAt instanceof Date ? revokedAt.getTime() : typeof revokedAt === 'number' ? revokedAt : Date.parse(revokedAt);
  if (!Number.isFinite(at)) return true; // unreadable: fail closed
  return (iat ?? 0) < at;
}

async function fromToken(token: string | undefined): Promise<PlatformViewer | null> {
  const session = await verifyPlatformToken(token);
  if (!session || session.stage !== 'full') return null;
  const user = await findPlatformUserById(session.sub);
  if (!user || user.status !== 'active') return null;
  // A password, two-factor, role or status change by an owner ends older sessions.
  if (issuedBeforeRevocation(session.iat, user.sessions_revoked_at)) return null;
  // With two-factor required, an account that never set it up has no full access.
  if (platformMfaRequired() && !user.totp_enabled) return null;
  const revoked = user.sessions_revoked_at ? new Date(user.sessions_revoked_at).getTime() : null;
  return { id: user.id, email: user.email, name: user.name, role: user.platform_role, mfaEnabled: !!user.totp_enabled, sessionsRevokedAt: revoked };
}

export async function getPlatformViewer(request: NextRequest): Promise<PlatformViewer | null> {
  return fromToken(request.cookies.get(PLATFORM_COOKIE)?.value);
}

/** For server-rendered /platform pages. */
export async function getPlatformViewerFromCookies(): Promise<PlatformViewer | null> {
  const store = await cookies();
  return fromToken(store.get(PLATFORM_COOKIE)?.value);
}

/** What each platform role may do (design §7.10). */
export const PLATFORM_PERMISSIONS = {
  manageOrganizations: ['owner', 'admin'] as PlatformRole[],
  viewOrganizations: ['owner', 'admin', 'support', 'billing'] as PlatformRole[],
  managePlans: ['owner', 'admin'] as PlatformRole[],
  manageModules: ['owner', 'admin'] as PlatformRole[],
  manageCustomizations: ['owner', 'admin'] as PlatformRole[],
  // Where an organization's data lives (dedicated database, connection test).
  // Host names are shown to owners and admins; only owners change anything.
  viewInfrastructure: ['owner', 'admin'] as PlatformRole[],
  manageInfrastructure: ['owner'] as PlatformRole[],
  manageBilling: ['owner', 'admin', 'billing'] as PlatformRole[],
  manageTeam: ['owner'] as PlatformRole[],
  supportAccess: ['owner', 'admin', 'support'] as PlatformRole[],
  manageAnnouncements: ['owner', 'admin'] as PlatformRole[],
  manageFeatureFlags: ['owner', 'admin'] as PlatformRole[],
  // Who is emailed about Platform notifications. The addresses themselves get no access.
  manageNotificationEmails: ['owner', 'admin'] as PlatformRole[]
};

export function platformCan(viewer: PlatformViewer, permission: keyof typeof PLATFORM_PERMISSIONS): boolean {
  return PLATFORM_PERMISSIONS[permission].includes(viewer.role);
}

// Brute-force brake for Platform sign-in, two-factor and step-up: 5 counted
// attempts per account (or IP) in 15 minutes lock it for the rest of the
// window. Kept in lib/platform/rateLimits.ts — in the database by default, so
// a restart doesn't reset it and every app instance shares it
// (docs/enterprise-saas-audit.md §20).
//
// The attempt is counted BEFORE the password or code is checked, so parallel
// guesses can't all get past a "not locked yet" check. A failure leaves it
// counted; a success either gives it back (release) or resets the account's
// count (clear), as each route decides.
export const PLATFORM_LOGIN_LIMIT: RateLimitRule = { max: 5, windowMs: 15 * 60 * 1000 };

/** Counts one attempt against every key, or null when one is locked (answer 429). */
export function beginPlatformAttempt(keys: string[], now = Date.now()): Promise<RateLimitTicket | null> {
  return takeRateLimitSlots(keys, PLATFORM_LOGIN_LIMIT, now);
}
