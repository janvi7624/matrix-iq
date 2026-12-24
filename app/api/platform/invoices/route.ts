import { NextRequest, NextResponse } from 'next/server';
import { platformRoute } from '@/lib/platform/routeAuth';
import { createManualInvoice, getGstSettings, INVOICE_STATUSES, InvoiceInputError, listInvoices, type InvoiceStatus } from '@/lib/platform/billing';
import { parseManualInvoiceInput, INVOICE_KINDS, type InvoiceKind } from '@/lib/platform/invoiceRules';

export async function GET(request: NextRequest) {
  const auth = await platformRoute(request, 'viewOrganizations');
  if (auth instanceof NextResponse) return auth;
  const params = request.nextUrl.searchParams;
  const status = params.get('status') as InvoiceStatus | null;
  const kind = params.get('kind') as InvoiceKind | null;
  return NextResponse.json({
    invoices: await listInvoices({ status: status && INVOICE_STATUSES.includes(status) ? status : undefined, kind: kind && INVOICE_KINDS.includes(kind) ? kind : undefined })
  });
}

// A manual invoice (subscription, add-on, infrastructure, maintenance or
// other) made of lines. Customization invoices come from the customization
// request; monthly subscriptions can be generated (./generate).
export async function POST(request: NextRequest) {
  const auth = await platformRoute(request, 'manageBilling');
  if (auth instanceof NextResponse) return auth;
  try {
    const gst = await getGstSettings();
    const input = parseManualInvoiceInput(((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>, gst.defaultRate);
    const invoice = await createManualInvoice(input, auth.viewer.email);
    await auth.audit('Invoice created', input.organizationId, { number: invoice.number, kind: invoice.kind, total: invoice.total });
    return NextResponse.json({ invoice }, { status: 201 });
  } catch (error) {
    if (error instanceof InvoiceInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
