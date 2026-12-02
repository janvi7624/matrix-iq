import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { canAdministerAi, redactRunsForViewer } from '@/lib/ai/aiAccess';
import { departmentsManagedBy } from '@/lib/departmentStore';
import { listRuns } from '@/lib/ai/aiRunStore';

// /api/admin/ai/runs — change A.
//
// Admin-only AND redacted. Two layers for one rule, on purpose:
//
//   1. canAdministerAi gates the route, so nobody below admin reaches it.
//   2. redactRunsForViewer strips output_json for runs outside the viewer's
//      departments anyway, and raw_prompt for everyone.
//
// The second is not redundant. listRuns is the only reader today, but the
// redaction is where the rule lives, so the day this data appears on a
// department dashboard or inside the knowledge screens it arrives already
// scoped instead of needing the check remembered a second time. raw_prompt is
// additionally never SELECTed (see RUN_LOG_ATTRIBUTES), so the most sensitive
// column in the schema has two independent reasons never to leave Postgres.

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canAdministerAi(viewer.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  try {
    const params = request.nextUrl.searchParams;
    const runs = await listRuns({
      departmentId: params.get('departmentId') || undefined,
      status: params.get('status') || undefined,
      limit: Number(params.get('limit')) || undefined
    });

    const managed = await departmentsManagedBy(viewer.username);
    const redacted = redactRunsForViewer(runs, {
      role: viewer.role,
      managedDepartmentIds: managed.map((d) => d.id)
    });

    return NextResponse.json(redacted);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
