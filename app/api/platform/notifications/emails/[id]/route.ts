import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { removeNotificationEmail } from '@/lib/platform/notifications';

// Takes an address off the list: it gets no more notification emails.
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageNotificationEmails');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const email = isUuid(id) ? await removeNotificationEmail(id) : null;
  if (!email) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  await auth.audit('Notification email removed', null, { email });
  return NextResponse.json({ ok: true });
}
