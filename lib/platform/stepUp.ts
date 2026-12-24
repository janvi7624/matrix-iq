import { NextRequest, NextResponse } from 'next/server';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { issuedBeforeRevocation, type PlatformViewer } from './viewer';
import { platformMfaRequired } from './session';

// Step-up confirmation for sensitive Platform actions
// (docs/enterprise-saas-audit.md §17; brief §11 "Require MFA or step-up
// authentication for sensitive infrastructure actions").
//
// Changing where an organization's data lives, moving it, approving an
// infrastructure request or changing the Platform team needs a FRESH
// authenticator code — not just a signed-in session. A correct code at
// /api/platform/auth/step-up sets a separate, short-lived cookie bound to
// that person; it lapses after STEP_UP_TTL_MS, on sign-out, and when their
// sessions are revoked.
//
// Someone WITH two-factor confirms with a code. Someone without it confirms
// by re-entering their own sign-in password (fail closed all the same: no
// fresh confirmation, no sensitive action) — unless PLATFORM_MFA=required,
// which makes everyone set up an authenticator first.

export const STEP_UP_COOKIE = 'mx_platform_stepup';
export const STEP_UP_TTL_MS = 10 * 60 * 1000;
const DOMAIN = 'platform-stepup:';

interface StepUpClaims {
  sub: string;
  iat: number;
  exp: number;
}

function secret(): string | null {
  return process.env.PLATFORM_SESSION_SECRET || process.env.ADMIN_SESSION_SECRET || null;
}

const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url');

export function createStepUpToken(userId: string, now = Date.now()): string {
  const s = secret();
  if (!s) throw new Error('PLATFORM_SESSION_SECRET (or ADMIN_SESSION_SECRET) is not configured');
  const body = b64(JSON.stringify({ sub: userId, iat: now, exp: now + STEP_UP_TTL_MS } satisfies StepUpClaims));
  const sig = createHmac('sha256', s).update(DOMAIN + body).digest('base64url');
  return `${body}.${sig}`;
}

/** The claims of a valid, unexpired step-up token, or null. */
export function verifyStepUpToken(token: string | undefined | null, now = Date.now()): StepUpClaims | null {
  const s = secret();
  if (!token || !s) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = createHmac('sha256', s).update(DOMAIN + body).digest();
  let given: Buffer;
  try {
    given = Buffer.from(sig, 'base64url');
  } catch {
    return null;
  }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as StepUpClaims;
    if (typeof claims.sub !== 'string' || typeof claims.exp !== 'number' || typeof claims.iat !== 'number') return null;
    if (now > claims.exp || claims.iat > now + 60_000) return null;
    return claims;
  } catch {
    return null;
  }
}

export function stepUpCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict' as const,
    path: '/',
    maxAge: Math.floor(STEP_UP_TTL_MS / 1000)
  };
}

/** Is this viewer's step-up confirmation current? Pure apart from the clock. */
export function hasStepUp(token: string | undefined | null, viewer: Pick<PlatformViewer, 'id' | 'sessionsRevokedAt'>, now = Date.now()): boolean {
  const claims = verifyStepUpToken(token, now);
  if (!claims || claims.sub !== viewer.id) return false;
  return !issuedBeforeRevocation(claims.iat, viewer.sessionsRevokedAt ?? null);
}

/**
 * null when the request carries a current step-up for this viewer; otherwise
 * the 403 to send. `stepUp: 'enroll'` tells the page to set up two-factor
 * first; 'required' to ask for a code.
 */
export function requireStepUp(request: NextRequest, viewer: PlatformViewer): NextResponse | null {
  if (hasStepUp(request.cookies.get(STEP_UP_COOKIE)?.value, viewer)) return null;
  if (!viewer.mfaEnabled) {
    if (!platformMfaRequired()) {
      return NextResponse.json({ error: 'Confirm with your Platform sign-in password to continue.', stepUp: 'password' }, { status: 403 });
    }
    return NextResponse.json({ error: 'Set up two-factor sign-in to do this. It protects changes to infrastructure and the Platform team.', stepUp: 'enroll' }, { status: 403 });
  }
  return NextResponse.json({ error: 'Confirm with a code from your authenticator app to continue.', stepUp: 'required' }, { status: 403 });
}
