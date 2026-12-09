import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { buildFollowUpSheet, buildTeamFollowUpSheets } from '@/lib/salesFollowUpSheet';
import { istDate } from '@/lib/dailyReportTime';

// The signed-in person's own Follow-up Sheet for today (lib/salesFollowUpSheet.ts).
//
// Default: the viewer's own items only — there is no ?user=, so it needs no
// further access check; the feedback itself is saved through each record's
// existing endpoint (project remark / quotation follow-up / lead call),
// which carry their own permission checks.
//
// ?scope=team: the read-only supervision view. visibleFollowUpTeam decides
// who the viewer may oversee (everyone for a privileged role, otherwise the
// Sales departments they manage) and returns an empty list for anyone else,
// so this cannot widen access on its own.
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const today = istDate(new Date());
    if (request.nextUrl.searchParams.get('scope') === 'team') {
      const members = await buildTeamFollowUpSheets({ username: viewer.username, isPrivileged: viewer.isPrivileged }, today);
      return NextResponse.json({ date: today, members });
    }
    const sheet = await buildFollowUpSheet({ id: viewer.userId, username: viewer.username }, today);
    return NextResponse.json(sheet);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
