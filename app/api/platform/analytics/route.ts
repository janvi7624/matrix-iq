import { NextRequest, NextResponse } from 'next/server';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { getPlatformUsage } from '@/lib/platform/usage';

// Usage & feature analytics across every organization. Any platform role
// (owner / admin / support / billing) may read it.
export async function GET(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'viewOrganizations')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  try {
    return NextResponse.json(await getPlatformUsage());
  } catch (error) {
    console.error('[platform] analytics failed', error);
    return NextResponse.json({ error: 'Could not load usage analytics.' }, { status: 500 });
  }
}
