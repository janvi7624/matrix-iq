import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { findInvoice, invoiceBalance, InvoiceInputError, recordPayment } from '@/lib/platform/billing';
import { parsePaymentInput } from '@/lib/platform/invoiceRules';
import { readUploadFormData, UploadTooLargeError } from '@/lib/uploadRequest';
import { UnsupportedFileTypeError } from '@/lib/fileStorage';
import { istDate } from '@/lib/dailyReportTime';

// Records an offline payment (bank / UPI / cheque / cash) against an issued
// invoice, pending verification. multipart/form-data: amount, method,
// reference, paidOn, notes, proof (optional file).
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageBilling');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const invoice = isUuid(id) ? await findInvoice(id) : null;
  if (!invoice) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    const form = await readUploadFormData(request);
    const raw: Record<string, unknown> = {};
    for (const k of ['amount', 'method', 'reference', 'paidOn', 'notes']) raw[k] = String(form.get(k) ?? '');
    const input = parsePaymentInput(raw, await invoiceBalance(id), istDate(new Date()));
    const proof = form.get('proof');
    const payment = await recordPayment(invoice, input, auth.viewer.email, proof instanceof File ? proof : null);
    await auth.audit('Payment recorded', invoice.organization_id, { invoice: invoice.number, paymentId: payment.id, amount: payment.amount, method: payment.method, reference: payment.reference });
    return NextResponse.json({ payment }, { status: 201 });
  } catch (error) {
    if (error instanceof InvoiceInputError || error instanceof UnsupportedFileTypeError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof UploadTooLargeError) return NextResponse.json({ error: error.message }, { status: 413 });
    throw error;
  }
}
