import { Suspense } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/auth';
import { findUserById } from '@/lib/userStore';
import { teamTasksViewerFor } from '@/lib/teamTasksPageGuard';
import TasksPageView from '@/components/TasksPageView';

// Workspace › Tasks: My Tasks, plus a Team Tasks tab for whoever the
// team-tasks module is open to (see components/TasksPageView.tsx).
// Suspense is required because the view reads useSearchParams.
export default async function MyTasksPage() {
  const cookieStore = await cookies();
  const session = await verifySessionToken(cookieStore.get(SESSION_COOKIE)?.value);
  if (!session) redirect('/login');

  const user = await findUserById(session.sub);
  if (!user) redirect('/login');

  const team = await teamTasksViewerFor(user);

  return (
    <Suspense fallback={null}>
      <TasksPageView
        currentUser={{ username: user.username, name: user.name }}
        team={team && { username: team.username, name: team.name, isPrivileged: team.isPrivileged, isDepartmentManager: team.isDepartmentManager, managedDepartments: team.managedDepartments }}
      />
    </Suspense>
  );
}
