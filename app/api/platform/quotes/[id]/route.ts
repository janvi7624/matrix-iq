import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { canMoveQuote, findQuote, QUOTE_STATUSES, setQuoteStatus, type QuoteStatus } from '@/lib/platform/subscriptionStore';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'viewOrganizations');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const quote = isUuid(id) ? await findQuote(id) : null;
  if (!quote) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ quote });
}

// PATCH { status } — draft → sent → accepted / rejected; expired can be reopened as a draft. Audited.
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageBilling');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const quote = isUuid(id) ? await findQuote(id) : null;
  if (!quote) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = await request.json().catch(() => null);
  const status = body?.status as QuoteStatus;
  if (!QUOTE_STATUSES.includes(status)) return NextResponse.json({ error: 'Status is not valid.' }, { status: 400 });
  if (!canMoveQuote(quote.status, status)) return NextResponse.json({ error: `A ${quote.status} quotation can't be marked ${status}.` }, { status: 400 });
  await setQuoteStatus(id, status, auth.viewer.email);
  await auth.audit('Subscription quotation status changed', quote.organization_id, { number: quote.number, from: quote.status, to: status });
  return NextResponse.json({ ok: true });
}
