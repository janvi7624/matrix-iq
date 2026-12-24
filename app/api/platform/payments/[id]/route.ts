import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { findPayment, InvoiceInputError, rejectPayment, verifyPayment } from '@/lib/platform/billing';

// Manual verification of an offline payment: { action: 'verify' } or
// { action: 'reject', reason }. A second person verifies; an owner may verify
// their own entry.
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageBilling');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const payment = isUuid(id) ? await findPayment(id) : null;
  if (!payment) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  try {
    if (body.action === 'verify') {
      const updated = await verifyPayment(id, { email: auth.viewer.email, selfAllowed: auth.viewer.role === 'owner' });
      await auth.audit('Payment verified', payment.organization_id, { invoice: payment.invoice_number, paymentId: id, amount: payment.amount, receipt: updated.receipt_number });
      return NextResponse.json({ payment: updated });
    }
    if (body.action === 'reject') {
      const reason = typeof body.reason === 'string' ? body.reason : '';
      const updated = await rejectPayment(id, reason, auth.viewer.email);
      await auth.audit('Payment rejected', payment.organization_id, { invoice: payment.invoice_number, paymentId: id, amount: payment.amount, reason });
      return NextResponse.json({ payment: updated });
    }
    return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  } catch (error) {
    if (error instanceof InvoiceInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
