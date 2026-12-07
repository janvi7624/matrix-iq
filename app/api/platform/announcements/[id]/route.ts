import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { isUuid } from '@/lib/db';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { logPlatformAction } from '@/lib/platform/store';
import { PLAN_IDS } from '@/lib/platform/plans';
import { validateAnnouncementInput } from '@/lib/platform/announcementRules';
import { deleteAnnouncement, findAnnouncement, listAnnouncements, setAnnouncementActive, updateAnnouncement } from '@/lib/platform/announcements';

type Ctx = { params: Promise<{ id: string }> };

// PATCH { active: boolean } → activate / deactivate; any other body is a full
// edit (validated like POST). DELETE removes it. Owner / admin; audited.
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageAnnouncements')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const existing = await findAnnouncement(id);
  if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = await request.json().catch(() => null);
  const ip = getClientIp(request);
  try {
    if (body && typeof body === 'object' && Object.keys(body).length === 1 && typeof body.active === 'boolean') {
      await setAnnouncementActive(id, body.active);
      await logPlatformAction({
        actorId: viewer.id,
        actorEmail: viewer.email,
        action: body.active ? 'Announcement activated' : 'Announcement deactivated',
        details: { id, title: existing.title },
        ip
      });
    } else {
      const result = validateAnnouncementInput(body, Date.now(), PLAN_IDS);
      if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
      await updateAnnouncement(id, result.value);
      await logPlatformAction({
        actorId: viewer.id,
        actorEmail: viewer.email,
        action: 'Announcement updated',
        details: {
          id,
          before: { title: existing.title, level: existing.level, audience: existing.audience, audienceIds: existing.audience_ids, startsAt: existing.starts_at, endsAt: existing.ends_at, active: existing.active },
          after: { title: result.value.title, level: result.value.level, audience: result.value.audience, audienceIds: result.value.audienceIds, startsAt: result.value.startsAt, endsAt: result.value.endsAt, active: result.value.active }
        },
        ip
      });
    }
    return NextResponse.json({ announcements: await listAnnouncements() });
  } catch (error) {
    console.error('[platform] update announcement failed', error);
    return NextResponse.json({ error: 'Could not save the announcement.' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: Ctx) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageAnnouncements')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const existing = await findAnnouncement(id);
  if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    await deleteAnnouncement(id);
    await logPlatformAction({ actorId: viewer.id, actorEmail: viewer.email, action: 'Announcement deleted', details: { id, title: existing.title }, ip: getClientIp(request) });
    return NextResponse.json({ announcements: await listAnnouncements() });
  } catch (error) {
    console.error('[platform] delete announcement failed', error);
    return NextResponse.json({ error: 'Could not delete the announcement.' }, { status: 500 });
  }
}
