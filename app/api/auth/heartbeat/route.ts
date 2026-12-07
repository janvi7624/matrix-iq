import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE, SESSION_IDLE_MS, createSessionToken, sessionCookieOptions, verifySessionToken } from '@/lib/auth';
import { apiErrorResponse } from '@/lib/apiError';

// Renews the signed session for another SESSION_IDLE_MS. The client calls this
// only after real interaction (components/SessionTimeoutWatcher.tsx), which is
// what makes the idle timeout mean "nobody is using this" rather than "no
// requests were made" — the notification bell polls in the background every
// 60s and would otherwise keep an abandoned screen signed in indefinitely.
//
// It can only ever extend a session that is still valid: an expired token
// fails verification here exactly as it does anywhere else, so this is not a
// way back in after being timed out.
export async function POST(request: NextRequest) {
  try {
    const session = await verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value);
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    // Re-signed from the existing claims only. Nothing here re-reads the user,
    // so a heartbeat can never widen what the session is allowed to do — role
    // and privilege changes still take effect on the next real login, the same
    // staleness trade-off the token already documents.
    //
    // EVERY claim must be carried forward. Omitting one does not leave it
    // unchanged — it erases it, because the new token is built from this
    // object alone. partnerId was missed when it was added, so each heartbeat
    // quietly turned a partner session into an unconfined one and proxy.ts
    // stopped keeping them inside /partner/**. A claim that restricts is the
    // most damaging kind to drop.
    const token = await createSessionToken({
      id: session.sub,
      username: session.username,
      role: session.role,
      mustChangePassword: session.mustChangePassword,
      isPrivileged: session.isPrivileged,
      partnerCreator: session.partnerCreator,
      departmentHead: session.departmentHead,
      partnerId: session.partnerId,
      organizationId: session.orgId,
      organizationSlug: session.orgSlug,
      // Carried forward unchanged, same as every other claim here — heartbeat
      // never re-reads the user, so it must not mint a fresh epoch of its own.
      // A revoked token (logout/password-change on another request) stays
      // revoked after a heartbeat: it keeps carrying the OLD epoch, which
      // still fails the live check the next time something actually reads
      // the DB (getViewerContext, /api/auth/me).
      sessionEpoch: session.sessionEpoch
    });

    const response = NextResponse.json({ ok: true, expiresInMs: SESSION_IDLE_MS });
    response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
    return response;
  } catch (error) {
    return apiErrorResponse(error);
  }
}
