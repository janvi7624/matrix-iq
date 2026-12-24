import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE, verifySessionToken } from './auth';
import { findUserById } from './userStore';
import { requestOrgId } from './tenant/requestOrg';

// Who may open /settings/billing (docs/enterprise-saas-audit.md §16): the
// organization's Super Admin. The organization is the signed-in user's own
// (requestOrgId reads the user row, not anything the request says) — an
// invoice id from the URL only ever resolves inside it.

export async function orgBillingAccess(): Promise<{ orgId: string } | { denied: true }> {
  const cookieStore = await cookies();
  const session = await verifySessionToken(cookieStore.get(SESSION_COOKIE)?.value);
  if (!session) redirect('/login');
  const user = await findUserById(session.sub);
  if (!user) redirect('/login');
  if (user.role !== 'superadmin') return { denied: true };
  const orgId = await requestOrgId();
  return orgId ? { orgId } : { denied: true };
}
