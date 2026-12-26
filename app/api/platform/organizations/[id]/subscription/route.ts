import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { listSubscriptionHistory, previewRenewal, PricingInputError, renewOrganization } from '@/lib/platform/subscriptionStore';

// An organization's subscription: its history, and renewal onto today's list
// prices (a deliberate step — list-price changes never reprice it on their own).
//   GET   history + what renewing would change
//   POST  { action: 'renew', note? } — audited, recorded in the history
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageOrganizations');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const [history, renewal] = await Promise.all([listSubscriptionHistory(id, 100), previewRenewal(id)]);
  return NextResponse.json({ history, renewal });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageOrganizations');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = await request.json().catch(() => null);
  if (body?.action !== 'renew') return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  try {
    const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 500) : '';
    const result = await renewOrganization(id, auth.viewer.email, note);
    await auth.audit('Subscription renewed at list prices', id, {
      plan: result.before.planId,
      monthlyBefore: result.before.currentMonthly,
      monthlyAfter: result.before.renewedMonthly,
      lockBefore: result.before.lock,
      lockAfter: result.lock
    });
    return NextResponse.json({ ok: true, monthlyBefore: result.before.currentMonthly, monthlyAfter: result.before.renewedMonthly });
  } catch (error) {
    if (error instanceof PricingInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
