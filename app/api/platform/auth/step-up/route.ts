import { NextRequest, NextResponse } from 'next/server';
import { verifyPassword } from '@/lib/passwords';
import { getClientIp } from '@/lib/requestIp';
import { beginPlatformAttempt, getPlatformViewer } from '@/lib/platform/viewer';
import { claimPlatformTotpStep, enablePlatformTotp, findPlatformUserById, logPlatformAction, setPlatformTotpSecret } from '@/lib/platform/store';
import { generateTotpSecret, matchTotpStep, totpUri } from '@/lib/platform/totp';
import type { RateLimitTicket } from '@/lib/platform/rateLimits';
import { createStepUpToken, STEP_UP_COOKIE, stepUpCookieOptions, STEP_UP_TTL_MS } from '@/lib/platform/stepUp';
import { platformMfaRequired } from '@/lib/platform/session';

// Step-up confirmation (docs/enterprise-saas-audit.md §17).
//
//   { code }                     a current authenticator code → a step-up
//                                cookie good for STEP_UP_TTL_MS. If two-factor
//                                was being set up, this also turns it on.
//   { action: 'password', password } for someone without two-factor (and
//                                PLATFORM_MFA not required): their sign-in
//                                password again → the same step-up cookie.
//   { action: 'setup', password } for someone without two-factor: their
//                                password again, then a new authenticator
//                                secret, shown once, to add to an app.
//
// Shares the login brute-force brake (5 failures / 15 minutes per account
// and per IP, lib/platform/viewer.ts). Every outcome is audited.

export async function POST(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ip = getClientIp(request);
  const keys = [`stepup:${viewer.id}`, `ip:${ip}`];
  // Counted before the password or code is checked. Only a wrong password or
  // code leaves it counted; every other answer gives it back.
  const attempt = await beginPlatformAttempt(keys);
  if (!attempt) return NextResponse.json({ error: 'Too many attempts. Try again in 15 minutes.' }, { status: 429 });
  let failed = false;
  try {
    return await confirm(request, viewer.id, ip, attempt, () => (failed = true));
  } finally {
    if (!failed) await attempt.release();
  }
}

async function confirm(request: NextRequest, viewerId: string, ip: string, attempt: RateLimitTicket, fail: () => void): Promise<NextResponse> {
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const user = await findPlatformUserById(viewerId);
  if (!user || user.status !== 'active') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const audit = (action: string) => logPlatformAction({ actorId: user.id, actorEmail: user.email, action, ip });

  if (body.action === 'password') {
    if (user.totp_enabled) return NextResponse.json({ error: 'Two-factor is on for you. Enter a code from your app.', stepUp: 'required' }, { status: 409 });
    if (platformMfaRequired()) return NextResponse.json({ error: 'Two-factor is required on this server. Set it up first.', stepUp: 'enroll' }, { status: 409 });
    const password = typeof body.password === 'string' ? body.password : '';
    if (!password || !(await verifyPassword(password, user.password_hash))) {
      fail();
      await audit('Step-up failed: wrong password');
      return NextResponse.json({ error: 'That password is not right. Use the password you sign in to the Platform with.' }, { status: 401 });
    }
    await attempt.clear();
    await audit('Step-up confirmed (password)');
    const response = NextResponse.json({ ok: true, validForSeconds: Math.floor(STEP_UP_TTL_MS / 1000) });
    response.cookies.set(STEP_UP_COOKIE, createStepUpToken(user.id), stepUpCookieOptions());
    return response;
  }

  if (body.action === 'setup') {
    if (user.totp_enabled) return NextResponse.json({ error: 'Two-factor is already on. Enter a code from your app.' }, { status: 409 });
    const password = typeof body.password === 'string' ? body.password : '';
    if (!password || !(await verifyPassword(password, user.password_hash))) {
      fail();
      await audit('Two-factor setup refused: wrong password');
      return NextResponse.json({ error: 'That password is not right.' }, { status: 401 });
    }
    const secret = generateTotpSecret();
    await setPlatformTotpSecret(user.id, secret);
    await audit('Two-factor setup started');
    return NextResponse.json({ secret, uri: totpUri(secret, user.email) });
  }

  const code = typeof body.code === 'string' ? body.code.trim() : '';
  if (!user.totp_secret) {
    return NextResponse.json({ error: 'Set up two-factor sign-in first.', stepUp: 'enroll' }, { status: 409 });
  }
  const step = matchTotpStep(user.totp_secret, code);
  if (step === null) {
    fail();
    await audit('Step-up failed');
    return NextResponse.json({ error: 'That code is not right. Check the time on your phone and try the newest code.' }, { status: 401 });
  }
  // Each code works once, the sign-in code included (docs/enterprise-saas-audit.md §19).
  if (!(await claimPlatformTotpStep(user.id, step))) {
    fail();
    await audit('Step-up failed: code reused');
    return NextResponse.json({ error: 'That code was already used. Wait for the next code in your app.' }, { status: 401 });
  }
  await attempt.clear();
  if (!user.totp_enabled) {
    await enablePlatformTotp(user.id);
    await audit('Platform two-factor enabled');
  }
  await audit('Step-up confirmed');
  const response = NextResponse.json({ ok: true, validForSeconds: Math.floor(STEP_UP_TTL_MS / 1000) });
  response.cookies.set(STEP_UP_COOKIE, createStepUpToken(user.id), stepUpCookieOptions());
  return response;
}
