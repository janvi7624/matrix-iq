import { NextRequest, NextResponse } from 'next/server';
import { platformRoute } from '@/lib/platform/routeAuth';
import { countUnreadNotifications, listNotifications, markNotificationRead, markNotificationsRead } from '@/lib/platform/notifications';

const ID = /^\d{1,18}$/;

// The signed-in person's Platform notifications, newest first, 50 at a time
// (?before=<last id shown>, ?limit=).
export async function GET(request: NextRequest) {
  const auth = await platformRoute(request, 'viewOrganizations');
  if (auth instanceof NextResponse) return auth;
  const sp = request.nextUrl.searchParams;
  const before = sp.get('before');
  if (before !== null && !ID.test(before)) return NextResponse.json({ error: 'Not valid.' }, { status: 400 });
  const [page, unread] = await Promise.all([listNotifications(auth.viewer.id, { before, limit: Number(sp.get('limit')) || undefined }), countUnreadNotifications(auth.viewer.id)]);
  return NextResponse.json({ ...page, unread });
}

// { id } marks one read; { upTo } marks that one and everything older. Only
// for the signed-in person: a teammate's stay unread.
export async function PATCH(request: NextRequest) {
  const auth = await platformRoute(request, 'viewOrganizations');
  if (auth instanceof NextResponse) return auth;
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  if (typeof body.id === 'string' && ID.test(body.id)) await markNotificationRead(auth.viewer.id, body.id);
  else if (typeof body.upTo === 'string' && ID.test(body.upTo)) await markNotificationsRead(auth.viewer.id, body.upTo);
  else return NextResponse.json({ error: 'Not valid.' }, { status: 400 });
  return NextResponse.json({ unread: await countUnreadNotifications(auth.viewer.id) });
}
