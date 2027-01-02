import { NextRequest, NextResponse } from 'next/server';
import { platformRoute } from '@/lib/platform/routeAuth';
import { addNotificationEmail } from '@/lib/platform/notifications';
import { NotificationInputError, parseNotificationEmail } from '@/lib/platform/notificationRules';

// Adds an address that gets every Platform notification by email. It is only a
// mailing list: no Platform account is made and the address can't sign in.
export async function POST(request: NextRequest) {
  const auth = await platformRoute(request, 'manageNotificationEmails');
  if (auth instanceof NextResponse) return auth;
  try {
    const added = await addNotificationEmail(parseNotificationEmail(await request.json().catch(() => null)), auth.viewer.email);
    await auth.audit('Notification email added', null, { email: added.email });
    return NextResponse.json({ email: added }, { status: 201 });
  } catch (error) {
    if (error instanceof NotificationInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
