import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { sendTestNotification } from '@/lib/platform/notifications';
import { NotificationInputError } from '@/lib/platform/notificationRules';

// Sends a sample notification to one address on the list.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageNotificationEmails');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  try {
    const email = isUuid(id) ? await sendTestNotification(id) : null;
    if (!email) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof NotificationInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error('[platform-notify] test email failed:', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'The email could not be sent. Check the address and try again.' }, { status: 502 });
  }
}
