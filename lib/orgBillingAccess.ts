import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE, verifySessionToken } from './auth';
import { findUserById } from './userStore';
import { requestOrgId } from './tenant/requestOrg';
import { isTopRole } from './orgTopRole';

// Who may open /settings/billing (docs/enterprise-saas-audit.md §16): the
// organization's top admin (lib/orgTopRole.ts). The organization is the signed-in user's own
// (requestOrgId reads the user row, not anything the request says) — an
// invoice id from the URL only ever resolves inside it.

/** For API routes: null = not signed in. */
export async function orgBillingUser(): Promise<{ orgId: string; user: { name: string; email: string; phone: string } } | { denied: true } | null> {
  const cookieStore = await cookies();
  const session = await verifySessionToken(cookieStore.get(SESSION_COOKIE)?.value);
  const user = session ? await findUserById(session.sub) : null;
  if (!user) return null;
  const orgId = await requestOrgId();
  return orgId && isTopRole(user.role, orgId) ? { orgId, user: { name: user.name || '', email: user.email || '', phone: user.phone || '' } } : { denied: true };
}

export async function orgBillingAccess(): Promise<{ orgId: string } | { denied: true }> {
  return (await orgBillingUser()) ?? redirect('/login');
}
