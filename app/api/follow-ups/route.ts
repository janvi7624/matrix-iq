import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { buildFollowUpSheet } from '@/lib/salesFollowUpSheet';
import { istDate } from '@/lib/dailyReportTime';

// The signed-in person's own Follow-up Sheet for today (lib/salesFollowUpSheet.ts).
// Always the viewer's own items — there is no ?user= — so it needs no further
// access check; the feedback itself is saved through each record's existing
// endpoint (project remark / quotation follow-up / lead call), which carry
// their own permission checks.
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const sheet = await buildFollowUpSheet({ id: viewer.userId, username: viewer.username }, istDate(new Date()));
    return NextResponse.json(sheet);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
