import { requireTmsPage } from '@/lib/tmsPageGuard';
import TmsCompletedProjectsView from '@/components/TmsCompletedProjectsView';

// Gated on 'tms-projects' — the same permission that governs the project
// list this page is a view of. The nav tile has its own module key
// ('tms-completed-projects', see lib/moduleConfigStore.ts) so an admin can
// show or hide the tile without touching project permissions.
export default async function TmsCompletedProjectsPage() {
  await requireTmsPage('tms-projects');
  return <TmsCompletedProjectsView />;
}
