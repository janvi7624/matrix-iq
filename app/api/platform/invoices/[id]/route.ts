import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { findInvoice, INVOICE_STATUSES, InvoiceInputError, listInvoiceLines, listPayments, setInvoiceStatus, type InvoiceStatus } from '@/lib/platform/billing';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Ctx) {
  const auth = await platformRoute(request, 'viewOrganizations');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const invoice = isUuid(id) ? await findInvoice(id) : null;
  if (!invoice) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const [lines, payments] = await Promise.all([listInvoiceLines(id), listPayments({ invoiceId: id })]);
  return NextResponse.json({ invoice, lines, payments });
}

// Issue / void; "paid" records a verified payment for what is still due.
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const auth = await platformRoute(request, 'manageBilling');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const invoice = isUuid(id) ? await findInvoice(id) : null;
  if (!invoice) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = await request.json().catch(() => null);
  const status = body?.status as InvoiceStatus;
  if (!INVOICE_STATUSES.includes(status)) return NextResponse.json({ error: 'Unknown status.' }, { status: 400 });
  try {
    await setInvoiceStatus(id, status, typeof body?.paymentRef === 'string' ? body.paymentRef : '', auth.viewer.email);
  } catch (error) {
    if (error instanceof InvoiceInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
  await auth.audit(`Invoice ${status}`, invoice.organization_id, { number: invoice.number, total: invoice.total });
  return NextResponse.json({ ok: true });
}
