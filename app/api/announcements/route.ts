import { NextResponse } from 'next/server';
import { requestOrgId } from '@/lib/tenant/requestOrg';
import { announcementsForOrganization } from '@/lib/platform/announcements';
import { orgWriteLock } from '@/lib/infrastructure/writeLocks';

// Shown while the organization's data is being moved (docs/enterprise-saas-audit.md §14).
const MAINTENANCE = {
  id: 'maintenance-data-migration',
  title: 'Maintenance in progress',
  body: 'Your data is being moved to a new database. You can keep reading, but changes can’t be saved until this finishes — usually a few minutes.',
  level: 'warning' as const
};

// Organization app: the platform announcements the current organization
// should see now (active, in their time window, targeted at this org or its
// plan) — read by components/AnnouncementBanner.tsx. proxy.ts already
// requires an org session for /api/*; the org comes from that session.
export async function GET() {
  const orgId = await requestOrgId();
  if (!orgId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const maintenance = (await orgWriteLock(orgId).catch(() => null)) === 'migrating';
  try {
    const announcements = await announcementsForOrganization(orgId);
    return NextResponse.json({ announcements: maintenance ? [MAINTENANCE, ...announcements] : announcements }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    // Never break a page over a banner (e.g. before the migration has run).
    console.error('[announcements] load failed', error);
    return NextResponse.json({ announcements: maintenance ? [MAINTENANCE] : [] });
  }
}
