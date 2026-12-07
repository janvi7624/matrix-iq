import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { createInvoice, INVOICE_STATUSES, InvoiceInputError, listInvoices, parseInvoiceInput, type InvoiceStatus } from '@/lib/platform/billing';
import { findOrganization, logPlatformAction } from '@/lib/platform/store';

export async function GET(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const status = request.nextUrl.searchParams.get('status') as InvoiceStatus | null;
  return NextResponse.json({ invoices: await listInvoices({ status: status && INVOICE_STATUSES.includes(status) ? status : undefined }) });
}

export async function POST(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageBilling')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  try {
    const input = parseInvoiceInput((await request.json().catch(() => null)) ?? {});
    if (!(await findOrganization(input.organizationId))) throw new InvoiceInputError('Organization not found.');
    const invoice = await createInvoice(input, viewer.email);
    await logPlatformAction({ actorId: viewer.id, actorEmail: viewer.email, organizationId: input.organizationId, action: 'Invoice created', details: { number: invoice.number, total: invoice.total }, ip: getClientIp(request) });
    return NextResponse.json({ invoice }, { status: 201 });
  } catch (error) {
    if (error instanceof InvoiceInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
