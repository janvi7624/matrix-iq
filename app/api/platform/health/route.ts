import { NextRequest, NextResponse } from 'next/server';
import { getPlatformViewer } from '@/lib/platform/viewer';
import { getHealthReport } from '@/lib/platform/health';

// System health readings (lib/platform/health.ts). Any platform user.
export async function GET(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json(await getHealthReport(), { headers: { 'Cache-Control': 'no-store' } });
}
