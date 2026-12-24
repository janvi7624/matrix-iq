import { NextResponse } from 'next/server';
import { PLATFORM_COOKIE, platformCookieOptions } from '@/lib/platform/session';
import { STEP_UP_COOKIE, stepUpCookieOptions } from '@/lib/platform/stepUp';

export async function POST() {
  const response = NextResponse.json({ ok: true });
  response.cookies.set(PLATFORM_COOKIE, '', { ...platformCookieOptions('full'), maxAge: 0 });
  // A step-up confirmation never outlives the session it was given in.
  response.cookies.set(STEP_UP_COOKIE, '', { ...stepUpCookieOptions(), maxAge: 0 });
  return response;
}
