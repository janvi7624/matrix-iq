import { NextResponse } from 'next/server';
import { requestOrgId } from '@/lib/tenant/requestOrg';
import { announcementsForOrganization } from '@/lib/platform/announcements';

// Organization app: the platform announcements the current organization
// should see now (active, in their time window, targeted at this org or its
// plan) — read by components/AnnouncementBanner.tsx. proxy.ts already
// requires an org session for /api/*; the org comes from that session.
export async function GET() {
  const orgId = await requestOrgId();
  if (!orgId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return NextResponse.json({ announcements: await announcementsForOrganization(orgId) }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    // Never break a page over a banner (e.g. before the migration has run).
    console.error('[announcements] load failed', error);
    return NextResponse.json({ announcements: [] });
  }
}
