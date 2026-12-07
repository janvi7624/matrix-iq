import { NextRequest, NextResponse } from 'next/server';
import { getPlatformViewer } from '@/lib/platform/viewer';
import { canViewCosts, currentMonth, getCostReport, parseMonth } from '@/lib/platform/costs';

// Monthly cost / revenue / margin per organization. Owner, admin and billing.
// ?month=YYYY-MM (default: the current month, India time).
export async function GET(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canViewCosts(viewer.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const range = parseMonth(request.nextUrl.searchParams.get('month') || currentMonth(new Date()));
  if (!range) return NextResponse.json({ error: 'month must be YYYY-MM.' }, { status: 400 });
  try {
    return NextResponse.json(await getCostReport(range));
  } catch (error) {
    console.error('[platform] cost report failed', error);
    return NextResponse.json({ error: 'Could not load the cost report.' }, { status: 500 });
  }
}
