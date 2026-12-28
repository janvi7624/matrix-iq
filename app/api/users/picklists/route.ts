import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { getOrgPicklists } from '@/lib/orgPeople';
import { apiErrorResponse } from '@/lib/apiError';

// Any signed-in staff member — the named people of their own organization for
// the lead Reference, project Source and site-visit team pickers.
export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (viewer.partnerId) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  try {
    return NextResponse.json(await getOrgPicklists());
  } catch (error) {
    return apiErrorResponse(error);
  }
}
