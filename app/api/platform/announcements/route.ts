import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { logPlatformAction } from '@/lib/platform/store';
import { PLAN_IDS } from '@/lib/platform/plans';
import { validateAnnouncementInput } from '@/lib/platform/announcementRules';
import { createAnnouncement, listAnnouncements } from '@/lib/platform/announcements';

// Platform announcements. GET: any platform user. POST: owner / admin, audited.
export async function GET(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json({ announcements: await listAnnouncements(), canManage: platformCan(viewer, 'manageAnnouncements') });
}

export async function POST(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageAnnouncements')) return NextResponse.json({ error: 'Only platform owners and admins can post announcements.' }, { status: 403 });
  const body = await request.json().catch(() => null);
  const result = validateAnnouncementInput(body, Date.now(), PLAN_IDS);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  try {
    const id = await createAnnouncement(result.value, viewer.email);
    await logPlatformAction({
      actorId: viewer.id,
      actorEmail: viewer.email,
      action: 'Announcement created',
      details: { id, title: result.value.title, level: result.value.level, audience: result.value.audience, audienceIds: result.value.audienceIds },
      ip: getClientIp(request)
    });
    return NextResponse.json({ id, announcements: await listAnnouncements() }, { status: 201 });
  } catch (error) {
    console.error('[platform] create announcement failed', error);
    return NextResponse.json({ error: 'Could not save the announcement.' }, { status: 500 });
  }
}
