import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { getOrgUsage } from '@/lib/platform/usage';

// Usage analytics for one organization (organization detail "Usage" tab).
export async function GET(request: NextRequest, { params }: { params: Promise<{ orgId: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'viewOrganizations')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { orgId } = await params;
  if (!isUuid(orgId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    const usage = await getOrgUsage(orgId);
    if (!usage) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json(usage);
  } catch (error) {
    console.error('[platform] org analytics failed', error);
    return NextResponse.json({ error: 'Could not load usage analytics.' }, { status: 500 });
  }
}
