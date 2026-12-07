import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { createPlatformToken, platformCookieOptions, PLATFORM_COOKIE, verifyPlatformToken } from '@/lib/platform/session';
import { enablePlatformTotp, findPlatformUserById, logPlatformAction, touchPlatformLogin } from '@/lib/platform/store';
import { verifyTotp } from '@/lib/platform/totp';
import { platformLoginLocked, recordPlatformLoginFailure } from '@/lib/platform/viewer';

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
  if (platformLoginLocked(keys)) {
    return NextResponse.json({ error: 'Too many attempts. Try again in 15 minutes.' }, { status: 429 });
  }

  const user = await findPlatformUserById(pending.sub);
  if (!user || user.status !== 'active' || !user.totp_secret || !verifyTotp(user.totp_secret, code)) {
    recordPlatformLoginFailure(keys);
    await logPlatformAction({ actorId: pending.sub, actorEmail: pending.email, action: 'Platform two-factor failed', ip });
    return NextResponse.json({ error: 'That code is not right. Check the time on your phone and try the newest code.' }, { status: 401 });
  }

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
