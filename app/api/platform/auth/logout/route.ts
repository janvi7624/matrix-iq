import { NextResponse } from 'next/server';
import { PLATFORM_COOKIE, platformCookieOptions } from '@/lib/platform/session';

export async function POST() {
  const response = NextResponse.json({ ok: true });
  response.cookies.set(PLATFORM_COOKIE, '', { ...platformCookieOptions('full'), maxAge: 0 });
  return response;
}
