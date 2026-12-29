import { requireTmsPage } from '@/lib/tmsPageGuard';
import ProjectsDashboardView from '@/components/tmsWorkspace/ProjectsDashboardView';

// TMS → Projects: a frontend-only demo (sample data in localStorage, no API).
export default async function TmsWorkspacePage() {
  const viewer = await requireTmsPage('tms-projects-workspace');
  return <ProjectsDashboardView currentUser={{ name: viewer.name || viewer.username }} />;
}
