import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE, createSessionToken, sessionCookieOptions } from '@/lib/auth';
import { verifyLogin, recordLogin, findUserStatusById } from '@/lib/userStore';
import { logLoginAttempt, isLoginLocked } from '@/lib/loginHistoryStore';
import { getClientIp } from '@/lib/requestIp';
import { apiErrorResponse } from '@/lib/apiError';
import { resolveIsPrivileged } from '@/lib/permissions';
import { isConfiguredPartnerCreator } from '@/lib/partnerAccess';
import { isUserADepartmentManager } from '@/lib/departmentStore';
import { runAsOrg, tenantScopingMode } from '@/lib/tenant/context';
import { NANTA_ORG_ID } from '@/lib/tenant/organizations';
import { orgAllowsLogin } from '@/lib/tenant/hostOrg';
import { getOrgServiceState } from '@/lib/tenant/orgStatus';
import { resolveLoginOrganization } from '@/lib/tenant/orgUsername';
import { getOrgBranding } from '@/lib/orgBranding';

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  // Trimmed here, not just client-side — credentials copy-pasted from
  // WhatsApp/email/notes routinely carry a trailing space or stray
  // whitespace character invisible in the input box, which silently fails
  // the exact username lookup below even though the password is right.
  const username = typeof body?.username === 'string' ? body.username.trim() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  const ip = getClientIp(request);

  if (!username || !password) {
    return NextResponse.json({ error: 'Username and password are required' }, { status: 400 });
  }

  // Which organization this sign-in is for comes from the username: everyone
  // signs in at the same address, and outside NANTA usernames are
  // "<org short name>.<name>" (allbotix.ravi -> Allbotix; anything else ->
  // NANTA). See lib/tenant/orgUsername.ts. Usernames are unique per
  // organization, so everything below runs inside it.
  const org = await resolveLoginOrganization(username, request.headers.get('host'));
  if (org?.status === 'suspended') {
    return NextResponse.json({ error: 'This organization is paused. Please contact your administrator.' }, { status: 403 });
  }
  if (!org || !orgAllowsLogin(org.status)) {
    return NextResponse.json({ error: 'There is no organization at this address.' }, { status: 404 });
  }
  if ((await getOrgServiceState(org.id))?.phase === 'stopped') {
    return NextResponse.json({ error: 'Your organization’s MatrixIQ subscription has ended, so the service has stopped. Your data is safe. Ask your administrator to contact NANTA TECH to renew it.' }, { status: 403 });
  }
  // With scoping off nothing is filtered by organization: anyone outside
  // NANTA would see NANTA's records. Refuse rather than leak.
  if (org.id !== NANTA_ORG_ID && tenantScopingMode() === 'off') {
    console.error('[login] refused a sign-in for another organization: TENANT_SCOPING is off on this server.');
    return NextResponse.json({ error: 'This organization is not available on this server yet. Please contact support.' }, { status: 503 });
  }

  return runAsOrg(org.id, () => login(username, password, ip, org));
}

async function login(username: string, password: string, ip: string, org: { id: string; slug: string }) {
  try {
    // Checked BEFORE touching the password at all, and rejected with the
    // exact same status/message as a wrong password below — an attacker
    // locked out can't tell that apart from simply guessing wrong again,
    // which is what keeps this from becoming a username-enumeration or
    // lockout-probing side channel.
    if (await isLoginLocked(username)) {
      await logLoginAttempt({ username, success: false, ip });
      return NextResponse.json({ error: 'Invalid username or password' }, { status: 401 });
    }

    const user = await verifyLogin(username, password);
    if (!user) {
      await logLoginAttempt({ username, success: false, ip });
      return NextResponse.json({ error: 'Invalid username or password' }, { status: 401 });
    }

    // recordLogin only stamps lastLoginAt (a display timestamp, not read back
    // here) — sessionEpoch is deliberately just READ from findUserStatusById,
    // never bumped by a login, or signing in from a second device would
    // silently kill the first one's session. See lib/userStore.ts's
    // touchSessionEpoch.
    //
    // viewerStatus (partnerId/sessionEpoch) is read via findUserStatusById
    // rather than taken from `user` because UserRecord deliberately has no
    // partner field: the binding is an access-control fact, not profile
    // data, and keeping it off the widely-passed user shape means no screen
    // can accidentally render or edit it.
    const [, , isPrivileged, viewerStatus, partnerCreator, departmentHead] = await Promise.all([
      recordLogin(user.id),
      logLoginAttempt({ username, success: true, ip }),
      resolveIsPrivileged(user.role),
      findUserStatusById(user.id),
      // Opens /admin/partners for the named sales staff who bring partners
      // in, without making them admins — see SessionPayload.partnerCreator.
      isConfiguredPartnerCreator(user.id),
      // Opens User Management for department heads on a non-privileged role
      // — see SessionPayload.departmentHead.
      isUserADepartmentManager(user.username)
    ]);
    const token = await createSessionToken({
      id: user.id,
      username: user.username,
      role: user.role,
      mustChangePassword: user.mustChangePassword,
      isPrivileged,
      partnerCreator,
      departmentHead,
      partnerId: viewerStatus?.partnerId,
      organizationId: viewerStatus?.organizationId || org.id,
      organizationSlug: org.slug,
      // The live value this user's row holds right now — see
      // SessionPayload.sessionEpoch. The fallback is unreachable in practice
      // (verifyLogin just confirmed this user row exists), kept only so the
      // type stays a plain number.
      sessionEpoch: viewerStatus?.sessionEpoch ?? Date.now()
    });
    const response = NextResponse.json({
      ok: true,
      user: { name: user.name, phone: user.phone, email: user.email, role: user.role, username: user.username },
      // Lets the login screen send a partner straight to the portal instead
      // of bouncing off `/` and through proxy.ts's redirect. Purely a
      // navigation hint — it grants nothing, and the real gate runs on every
      // subsequent request regardless of what the client does with it.
      isPartner: !!viewerStatus?.partnerId,
      // The signed-in organization's logo and name, so the app's sidebar
      // paints them on its first frame (the login page itself is shared by
      // every organization and can't know them in advance).
      branding: await getOrgBranding(org.id).catch(() => null)
    });
    response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
    return response;
  } catch (error) {
    return apiErrorResponse(error);
  }
}
