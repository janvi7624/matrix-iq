import { redirect } from 'next/navigation';
import { requireTeamTasksPage } from '@/lib/teamTasksPageGuard';
import { isModuleAccessAllowed } from '@/lib/moduleConfigStore';
import TeamTasksView from '@/components/TeamTasksView';

// Team Tasks now lives as a tab of the Tasks page (/my-tasks?tab=team), so old
// links and bookmarks land there. Someone who has Team Tasks but not My Tasks
// keeps this page as it was, since the Tasks page would not be in their menu.
export default async function TeamTasksPage() {
  const viewer = await requireTeamTasksPage();
  if (await isModuleAccessAllowed('my-tasks', { role: viewer.role, isPrivileged: viewer.isPrivileged, isDepartmentManager: viewer.isDepartmentManager, username: viewer.username })) redirect('/my-tasks?tab=team');

  return (
    <TeamTasksView
      currentUser={{
        username: viewer.username,
        name: viewer.name,
        isPrivileged: viewer.isPrivileged,
        isDepartmentManager: viewer.isDepartmentManager,
        managedDepartments: viewer.managedDepartments
      }}
    />
  );
}
