import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { marketingRequestStore } from '@/lib/marketingRequestStore';
import { isMarketingManager } from '@/lib/permissions';
import { listLinkedDailyEntries } from '@/lib/dailyReportLinkLog';
import { apiErrorResponse } from '@/lib/apiError';

// Daily-report entries (Marketing team) linked to this marketing request.
// Visible to whoever can see the request: Marketing managers / admins, or
// its requester, assignee or technical reviewer.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  try {
    const record = await marketingRequestStore.findById(id);
    if (!record || record.partner_id) return NextResponse.json({ error: 'Request not found' }, { status: 404 });
    const involved =
      record.created_by === viewer.username ||
      record.assigned_to_id === viewer.userId ||
      record.technical_member_id === viewer.userId;
    if (!involved && !(await isMarketingManager(viewer))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    return NextResponse.json({ entries: await listLinkedDailyEntries('marketing_request_id', id) });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
