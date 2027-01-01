import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/auth';
import { findUserById } from '@/lib/userStore';
import { resolveIsPrivileged } from '@/lib/permissions';
import { isTopRole } from '@/lib/orgTopRole';
import { requestOrgId } from '@/lib/tenant/requestOrg';
import ProjectsView from '@/components/ProjectsView';

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const cookieStore = await cookies();
  const session = await verifySessionToken(cookieStore.get(SESSION_COOKIE)?.value);
  if (!session) redirect('/login');

  const user = await findUserById(session.sub);
  if (!user) redirect('/login');

  const isPrivileged = await resolveIsPrivileged(user.role);

  // Client Master's "New Project" hand-off (?newForClient=…), read here on
  // the server and passed down, so the form is pre-filled however the page
  // was reached — a client-side link click included, where reading
  // window.location during the first render can still see the old URL.
  const sp = await searchParams;
  const one = (key: string) => {
    const v = sp[key];
    return (Array.isArray(v) ? v[0] : v) || '';
  };
  const newClient = one('newForClient')
    ? {
        name: one('newForClient'),
        key: one('newClientKey'),
        clientName: one('ncClient'),
        phone: one('ncPhone'),
        altContactPhone: one('ncAltPhone'),
        email: one('ncEmail')
      }
    : null;

  return <ProjectsView currentUser={{ username: user.username, role: user.role, isPrivileged, isTopAdmin: isTopRole(user.role, await requestOrgId()) }} newClient={newClient} />;
}
