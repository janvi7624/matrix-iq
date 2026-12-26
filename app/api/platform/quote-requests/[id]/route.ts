import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { findQuoteRequest, QUOTE_REQUEST_STATUSES, setQuoteRequestStatus, type QuoteRequestStatus } from '@/lib/platform/quoteRequestStore';

// Quotation requests from the public pricing page (Platform → Plans →
// Quotation requests). They belong to no organization.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'viewOrganizations');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const row = isUuid(id) ? await findQuoteRequest(id) : null;
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ request: row });
}

// PATCH { status } — new / contacted / quoted / closed, any order (a request
// can be reopened). Audited.
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageBilling');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const row = isUuid(id) ? await findQuoteRequest(id) : null;
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = await request.json().catch(() => null);
  const status = body?.status as QuoteRequestStatus;
  if (!QUOTE_REQUEST_STATUSES.includes(status)) return NextResponse.json({ error: 'Status is not valid.' }, { status: 400 });
  await setQuoteRequestStatus(id, status, auth.viewer.email);
  await auth.audit('Quotation request status changed', null, { company: row.company, from: row.status, to: status });
  return NextResponse.json({ ok: true });
}
