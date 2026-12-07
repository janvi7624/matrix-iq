import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { isUuid } from '@/lib/db';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { canTransition, findInvoice, INVOICE_STATUSES, setInvoiceStatus, type InvoiceStatus } from '@/lib/platform/billing';
import { logPlatformAction } from '@/lib/platform/store';

// Issue / mark paid / void.
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageBilling')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const invoice = await findInvoice(id);
  if (!invoice) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = await request.json().catch(() => null);
  const status = body?.status as InvoiceStatus;
  if (!INVOICE_STATUSES.includes(status) || !canTransition(invoice.status, status)) {
    return NextResponse.json({ error: `An invoice that is ${invoice.status} can't become ${status}.` }, { status: 400 });
  }
  await setInvoiceStatus(id, status, typeof body?.paymentRef === 'string' ? body.paymentRef : '');
  await logPlatformAction({ actorId: viewer.id, actorEmail: viewer.email, organizationId: invoice.organization_id, action: `Invoice ${status}`, details: { number: invoice.number, total: invoice.total }, ip: getClientIp(request) });
  return NextResponse.json({ ok: true });
}
