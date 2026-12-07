import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { getPlatformViewer } from '@/lib/platform/viewer';
import { canViewCosts, currentMonth, getOrgCostReport, parseMonth } from '@/lib/platform/costs';

// One organization's monthly costs (organization detail "Costs" tab).
// ?month=YYYY-MM (default: the current month, India time).
export async function GET(request: NextRequest, { params }: { params: Promise<{ orgId: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canViewCosts(viewer.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { orgId } = await params;
  if (!isUuid(orgId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const range = parseMonth(request.nextUrl.searchParams.get('month') || currentMonth(new Date()));
  if (!range) return NextResponse.json({ error: 'month must be YYYY-MM.' }, { status: 400 });
  try {
    const report = await getOrgCostReport(orgId, range);
    if (!report) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json(report);
  } catch (error) {
    console.error('[platform] org cost report failed', error);
    return NextResponse.json({ error: 'Could not load the cost report.' }, { status: 500 });
  }
}
