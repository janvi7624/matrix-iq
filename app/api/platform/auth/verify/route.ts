import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { createPlatformToken, platformCookieOptions, PLATFORM_COOKIE, verifyPlatformToken } from '@/lib/platform/session';
import { claimPlatformTotpStep, enablePlatformTotp, findPlatformUserById, logPlatformAction, touchPlatformLogin } from '@/lib/platform/store';
import { matchTotpStep } from '@/lib/platform/totp';
import { beginPlatformAttempt } from '@/lib/platform/viewer';

// Platform login, step 2 of 2: the 6-digit code from the authenticator app.
// Needs the 'mfa' session from step 1. Turns two-factor on the first time,
// and swaps the cookie for a 'full' session that reaches /platform.

export async function POST(request: NextRequest) {
  const pending = await verifyPlatformToken(request.cookies.get(PLATFORM_COOKIE)?.value);
  if (!pending || pending.stage !== 'mfa') {
    return NextResponse.json({ error: 'Your sign-in expired. Start again.' }, { status: 401 });
  }
  const body = await request.json().catch(() => null);
  const code = typeof body?.code === 'string' ? body.code : '';
  const ip = getClientIp(request);
  const keys = [`email:${pending.email}`, `ip:${ip}`];
  // Counted before the code is checked; a wrong or reused code leaves it counted.
  const attempt = await beginPlatformAttempt(keys);
  if (!attempt) {
    return NextResponse.json({ error: 'Too many attempts. Try again in 15 minutes.' }, { status: 429 });
  }

  const user = await findPlatformUserById(pending.sub);
  const step = user && user.status === 'active' && user.totp_secret ? matchTotpStep(user.totp_secret, code) : null;
  if (!user || step === null) {
    await logPlatformAction({ actorId: pending.sub, actorEmail: pending.email, action: 'Platform two-factor failed', ip });
    return NextResponse.json({ error: 'That code is not right. Check the time on your phone and try the newest code.' }, { status: 401 });
  }
  // Each code works once (docs/enterprise-saas-audit.md §19): a code seen over
  // someone's shoulder, or replayed from a captured request, is refused.
  if (!(await claimPlatformTotpStep(user.id, step))) {
    await logPlatformAction({ actorId: user.id, actorEmail: user.email, action: 'Platform two-factor code reused', ip });
    return NextResponse.json({ error: 'That code was already used. Wait for the next code in your app.' }, { status: 401 });
  }
  await attempt.release();

  if (!user.totp_enabled) {
    await enablePlatformTotp(user.id);
    await logPlatformAction({ actorId: user.id, actorEmail: user.email, action: 'Platform two-factor enabled', ip });
  }
  await touchPlatformLogin(user.id);
  await logPlatformAction({ actorId: user.id, actorEmail: user.email, action: 'Platform login', ip });

  const token = await createPlatformToken({ id: user.id, email: user.email, role: user.platform_role }, 'full');
  const response = NextResponse.json({ ok: true });
  response.cookies.set(PLATFORM_COOKIE, token, platformCookieOptions('full'));
  return response;
}
