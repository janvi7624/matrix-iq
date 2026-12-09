import { NextRequest, NextResponse } from 'next/server';
import { getTmsViewer, requireTmsAction } from '@/lib/tmsAccess';
import { canAccessTmsProjectRow, tmsProjectStore } from '@/lib/tmsProjectStore';
import { listLinkedDailyEntries } from '@/lib/dailyReportLinkLog';
import { apiErrorResponse } from '@/lib/apiError';

// Daily-report entries (R&D, Robotics, AV...) their authors linked to this
// TMS project. Same access rule as the project's own detail route.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getTmsViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await requireTmsAction(viewer, 'tms-projects', 'view'))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { id } = await params;
  try {
    const project = await tmsProjectStore.findById(id);
    if (!project) return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    if (!canAccessTmsProjectRow(viewer, project)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    return NextResponse.json({ entries: await listLinkedDailyEntries('linked_tms_project_id', id) });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
