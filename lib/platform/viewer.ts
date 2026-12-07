import type { NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { PLATFORM_COOKIE, platformMfaRequired, verifyPlatformToken, type PlatformRole } from './session';
import { findPlatformUserById } from './store';

// The signed-in platform user, re-checked against the database on every call
// (a deactivated platform user loses access immediately, whatever their
// cookie says). proxy.ts already refused anything without a full session;
// this is the second check every platform page and API makes itself.

export interface PlatformViewer {
  id: string;
  email: string;
  name: string;
  role: PlatformRole;
}

async function fromToken(token: string | undefined): Promise<PlatformViewer | null> {
  const session = await verifyPlatformToken(token);
  if (!session || session.stage !== 'full') return null;
  const user = await findPlatformUserById(session.sub);
  if (!user || user.status !== 'active') return null;
  // With two-factor required, an account that never set it up has no full access.
  if (platformMfaRequired() && !user.totp_enabled) return null;
  return { id: user.id, email: user.email, name: user.name, role: user.platform_role };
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
  manageBilling: ['owner', 'admin', 'billing'] as PlatformRole[],
  manageTeam: ['owner'] as PlatformRole[],
  supportAccess: ['owner', 'admin', 'support'] as PlatformRole[],
  manageAnnouncements: ['owner', 'admin'] as PlatformRole[],
  manageFeatureFlags: ['owner', 'admin'] as PlatformRole[]
};

export function platformCan(viewer: PlatformViewer, permission: keyof typeof PLATFORM_PERMISSIONS): boolean {
  return PLATFORM_PERMISSIONS[permission].includes(viewer.role);
}

// Brute-force brake for /platform/login: 5 failures per email (or IP) in 15
// minutes locks that email/IP for the rest of the window. In-process, which
// fits this app's single long-lived Node server.
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 5;
const failures = new Map<string, number[]>();

function recent(key: string, now: number): number[] {
  const list = (failures.get(key) || []).filter((t) => now - t < WINDOW_MS);
  failures.set(key, list);
  return list;
}

export function platformLoginLocked(keys: string[], now = Date.now()): boolean {
  return keys.some((k) => recent(k, now).length >= MAX_FAILURES);
}

export function recordPlatformLoginFailure(keys: string[], now = Date.now()): void {
  for (const k of keys) recent(k, now).push(now);
}

export function clearPlatformLoginFailures(keys: string[]): void {
  for (const k of keys) failures.delete(k);
}
