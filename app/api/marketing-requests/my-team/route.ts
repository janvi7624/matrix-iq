import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { listManagedTeam } from '@/lib/marketingTechTeam';

// The viewer's own team (people in the departments they manage) — the list a
// department manager picks from when handing a marketing request's technical
// review to one of their members. Empty for anyone who manages no department.
export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return NextResponse.json(await listManagedTeam(viewer.userId));
  } catch (error) {
    return apiErrorResponse(error);
  }
}
