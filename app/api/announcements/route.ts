import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { requestOrgId } from '@/lib/tenant/requestOrg';
import { announcementsForOrganization } from '@/lib/platform/announcements';
import { SITE } from '@/lib/landingContent';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/auth';
import { istDate } from '@/lib/dailyReportTime';
import { serviceMessage } from '@/lib/platform/serviceLifecycle';
import { getOrgServiceState } from '@/lib/tenant/orgStatus';
import { orgWriteLock } from '@/lib/infrastructure/writeLocks';

// Shown while the organization's data is being moved (docs/enterprise-saas-audit.md §14).
const MAINTENANCE = {
  id: 'maintenance-data-migration',
  title: 'Maintenance in progress',
  body: 'Your data is being moved to a new database. You can keep reading, but changes can’t be saved until this finishes — usually a few minutes.',
  level: 'warning' as const
};

// The organization's trial or subscription ended and service is about to stop:
// shown to its admins only. The id changes daily, so dismissing it hides it
// until tomorrow.
async function serviceEndingNotice(orgId: string) {
  const session = await verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session || session.partnerId || (session.role !== 'superadmin' && session.role !== 'admin')) return null;
  const state = await getOrgServiceState(orgId);
  const message = state && serviceMessage(state, SITE.email);
  if (!message) return null;
  return { id: `service-ending-${istDate(new Date())}`, title: message.title, body: message.body, level: message.urgent ? ('critical' as const) : ('warning' as const) };
}

// Organization app: the platform announcements the current organization
// should see now (active, in their time window, targeted at this org or its
// plan) — read by components/AnnouncementBanner.tsx. proxy.ts already
// requires an org session for /api/*; the org comes from that session.
export async function GET() {
  const orgId = await requestOrgId();
  if (!orgId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const maintenance = (await orgWriteLock(orgId).catch(() => null)) === 'migrating';
  const ending = await serviceEndingNotice(orgId).catch(() => null);
  const own = [...(maintenance ? [MAINTENANCE] : []), ...(ending ? [ending] : [])];
  try {
    const announcements = await announcementsForOrganization(orgId);
    return NextResponse.json({ announcements: [...own, ...announcements] }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    // Never break a page over a banner (e.g. before the migration has run).
    console.error('[announcements] load failed', error);
    return NextResponse.json({ announcements: own });
  }
}
