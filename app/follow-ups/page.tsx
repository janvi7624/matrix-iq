import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/auth';
import { findUserById } from '@/lib/userStore';
import { resolveIsPrivileged } from '@/lib/permissions';
import { isModuleAccessAllowed } from '@/lib/moduleConfigStore';
import { FOLLOW_UP_SHEET_MODULE_KEY, visibleFollowUpTeam } from '@/lib/salesFollowUpSheet';
import FollowUpSheetView from '@/components/FollowUpSheetView';

export default async function FollowUpsPage() {
  const cookieStore = await cookies();
  const session = await verifySessionToken(cookieStore.get(SESSION_COOKIE)?.value);
  if (!session) redirect('/login');
  const user = await findUserById(session.sub);
  if (!user) redirect('/login');
  const isPrivileged = await resolveIsPrivileged(user.role);
  // Sales departments only (the module's visibleToDepartments); privileged roles bypass.
  if (!(await isModuleAccessAllowed(FOLLOW_UP_SHEET_MODULE_KEY, { role: user.role, isPrivileged, department: user.department }))) redirect('/');
  // Whether to offer the Team tab at all, decided server-side by the same
  // helper the API enforces with — so the tab appears only for someone the
  // API would actually answer, and never as a button that returns nothing.
  const canViewTeam = (await visibleFollowUpTeam({ username: user.username, isPrivileged })).length > 0;
  return <FollowUpSheetView currentUserName={user.name || user.username} canViewTeam={canViewTeam} />;
}
