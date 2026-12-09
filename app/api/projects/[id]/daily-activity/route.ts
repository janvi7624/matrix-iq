import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { canAccessProject, findProjectById } from '@/lib/projectStore';
import { listLinkedDailyEntries } from '@/lib/dailyReportLinkLog';
import { apiErrorResponse } from '@/lib/apiError';

// Daily-report entries (GEM Sales, Sales, AI, R&D, Robotics, AV...) linked
// to this Sales Project via sales_project_id — shown on the project's page
// as its task log. Same access rule as the project itself.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  try {
    const project = await findProjectById(id);
    if (!project) return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    if (!(await canAccessProject(viewer.username, project))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    return NextResponse.json({ entries: await listLinkedDailyEntries('sales_project_id', id) });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
