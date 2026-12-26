import { NextRequest, NextResponse } from 'next/server';
import { getTmsViewer, requireTmsAction } from '@/lib/tmsAccess';
import { tmsProjectStore } from '@/lib/tmsProjectStore';
import { apiErrorResponse } from '@/lib/apiError';
import { TmsProjectRecord } from '@/lib/types';

// The Technical side's delivery record: every TMS project that actually got
// closed out, with the Completion & Handover record captured at closing
// (lib/tmsProjectCompletion.ts). This is the tech counterpart to the Sales
// side's "My Sold Projects" — that page is scoped to deals the VIEWER sold,
// which is meaningless for a technician or team lead who never sells.
//
// Scoping is not re-invented here: tmsProjectStore.list(viewer) already
// applies the exact department/role tiering every other TMS surface uses, so
// a team lead sees their department's completed work and a technical manager
// sees the whole technical estate — the same reach they have on /tms/projects.
// This route only narrows that list to status 'completed' and orders it by
// when the work actually closed.
function closedOn(p: TmsProjectRecord): string {
  return p.actual_close_date || p.completion_details?.submittedAt?.slice(0, 10) || p.updated_at?.slice(0, 10) || '';
}

export async function GET(request: NextRequest) {
  const viewer = await getTmsViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await requireTmsAction(viewer, 'tms-projects', 'view'))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  try {
    const all = await tmsProjectStore.list(viewer);
    const projects = all
      .filter((p) => p.status === 'completed')
      // Most recently delivered first; a project with no close date at all
      // sorts last rather than jumping to the top on an empty string.
      .sort((a, b) => (closedOn(b) || '0').localeCompare(closedOn(a) || '0'));
    return NextResponse.json({ projects });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
