import { NextRequest, NextResponse } from 'next/server';
import { verifyPassword } from '@/lib/passwords';
import { getClientIp } from '@/lib/requestIp';
import { createPlatformToken, platformCookieOptions, platformMfaRequired, PLATFORM_COOKIE } from '@/lib/platform/session';
import { findPlatformUserByEmail, logPlatformAction, setPlatformTotpSecret, touchPlatformLogin } from '@/lib/platform/store';
import { generateTotpSecret, totpUri } from '@/lib/platform/totp';
import { beginPlatformAttempt } from '@/lib/platform/viewer';

// Platform login, step 1 of 2: email + password. Success sets a short-lived
// 'mfa' session that is only good for step 2 (/api/platform/auth/verify).
// First login (two-factor not set up yet): a new authenticator secret is
// issued here and returned once, to be added to an authenticator app; step 2
// confirms it by entering a code from that app.

const GENERIC = 'Invalid email or password';

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  const ip = getClientIp(request);
  if (!email || !password) return NextResponse.json({ error: 'Email and password are required' }, { status: 400 });

  const keys = [`email:${email}`, `ip:${ip}`];
  // Counted before the password is checked; a wrong password leaves it counted.
  const attempt = await beginPlatformAttempt(keys);
  if (!attempt) {
    return NextResponse.json({ error: 'Too many attempts. Try again in 15 minutes.' }, { status: 429 });
  }

  const user = await findPlatformUserByEmail(email);
  if (!user || user.status !== 'active' || !(await verifyPassword(password, user.password_hash))) {
    await logPlatformAction({ actorId: user?.id ?? null, actorEmail: email, action: 'Platform login failed', ip });
    return NextResponse.json({ error: GENERIC }, { status: 401 });
  }
  await attempt.clear();

  // Two-factor is optional (PLATFORM_MFA=required turns it on for everyone).
  // An account without it signs straight in.
  if (!user.totp_enabled && !platformMfaRequired()) {
    await touchPlatformLogin(user.id);
    await logPlatformAction({ actorId: user.id, actorEmail: user.email, action: 'Platform login', ip });
    const full = await createPlatformToken({ id: user.id, email: user.email, role: user.platform_role }, 'full');
    const done = NextResponse.json({ ok: true, step: 'done' });
    done.cookies.set(PLATFORM_COOKIE, full, platformCookieOptions('full'));
    return done;
  }

  let setup: { secret: string; uri: string } | null = null;
  if (!user.totp_enabled) {
    const secret = generateTotpSecret();
    await setPlatformTotpSecret(user.id, secret);
    setup = { secret, uri: totpUri(secret, user.email) };
  }

  const token = await createPlatformToken({ id: user.id, email: user.email, role: user.platform_role }, 'mfa');
  const response = NextResponse.json({ ok: true, step: setup ? 'setup' : 'code', setup });
  response.cookies.set(PLATFORM_COOKIE, token, platformCookieOptions('mfa'));
  return response;
}
