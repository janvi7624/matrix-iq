import { Suspense } from 'react';
import { requireTmsPage } from '@/lib/tmsPageGuard';
import ProjectWorkspaceView from '@/components/tmsWorkspace/ProjectWorkspaceView';

// One project's workspace in TMS → Projects (frontend-only demo).
export default async function TmsWorkspaceProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireTmsPage('tms-projects-workspace');
  const { id } = await params;
  return (
    <Suspense>
      <ProjectWorkspaceView projectId={id} currentUser={{ name: viewer.name || viewer.username }} />
    </Suspense>
  );
}
