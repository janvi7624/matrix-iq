import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE, getSessionFromRequest, sessionCookieOptions } from '@/lib/auth';
import { findUserById, updateUser } from '@/lib/userStore';
import { apiErrorResponse } from '@/lib/apiError';
import { reissueSessionToken } from '@/lib/sessionReissue';

// "Skip for now" on the forced first-login password screen: keeps the
// password the user was given and lets them into the app. Clears the
// mustChangePassword flag on the account (so they aren't asked again) and in
// the session, which proxy.ts reads to decide the redirect. They can still
// change it any time at /change-password.
export async function POST(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const user = await findUserById(session.sub);
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (user.mustChangePassword) await updateUser(user.id, { mustChangePassword: false });
    const token = await reissueSessionToken({ ...user, mustChangePassword: false }, session);
    const response = NextResponse.json({ ok: true });
    response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
    return response;
  } catch (error) {
    return apiErrorResponse(error);
  }
}
