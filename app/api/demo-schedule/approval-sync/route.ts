import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { getDemoApprovalSync, setDemoApprovalSync } from '@/lib/demoApprovalSync';
import { listDepartmentManagers } from '@/lib/departmentStore';
import { directReportIdsForUsername } from '@/lib/reportingManagers';

// Manager Settings — "Sync Manager & Assigned Person Approval".
//
// The setting belongs to the manager, not to the demo: each manager saves
// their own, and a demo is synced only when every manager who may approve it
// has theirs on (see lib/demoApprovalSync.ts).

/** Only someone who actually approves demos has anything to toggle. */
async function canToggle(username: string, isPrivileged: boolean): Promise<boolean> {
  const managers = await listDepartmentManagers();
  if (Object.values(managers).some((list) => list.some((m) => m.username === username))) return true;
  if ((await directReportIdsForUsername(username)).length) return true;
  // admin/superadmin override every approval step, so they can hold the
  // setting too — otherwise an admin-approved demo could never be synced.
  return isPrivileged;
}

export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return NextResponse.json({
      enabled: await getDemoApprovalSync(viewer.userId),
      canToggle: await canToggle(viewer.username, viewer.isPrivileged)
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function PATCH(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  if (!body || typeof body.enabled !== 'boolean') {
    return NextResponse.json({ error: 'enabled must be true or false' }, { status: 400 });
  }
  try {
    if (!(await canToggle(viewer.username, viewer.isPrivileged))) {
      return NextResponse.json({ error: 'Forbidden — managers only' }, { status: 403 });
    }
    await setDemoApprovalSync(viewer.userId, body.enabled);
    return NextResponse.json({ enabled: body.enabled, canToggle: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
