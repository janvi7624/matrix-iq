import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { generateMonthlyInvoices, generateSubscriptionInvoices, InvoiceInputError } from '@/lib/platform/billing';

// Drafts a month's subscription invoices from what each organization pays
// for every month — plan, extra employees, add-ons, priced module grants and
// agreed recurring customization fees, and infrastructure as its own lines
// (or its own invoice when billed separately). One-time fees are never included.
// { month: 'yyyy-mm', organizationId? } — without an organization, every active one.
export async function POST(request: NextRequest) {
  const auth = await platformRoute(request, 'manageBilling');
  if (auth instanceof NextResponse) return auth;
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const month = typeof body.month === 'string' ? body.month : '';
  const organizationId = typeof body.organizationId === 'string' && body.organizationId ? body.organizationId : null;
  try {
    if (organizationId) {
      if (!isUuid(organizationId)) throw new InvoiceInputError('Pick an organization.');
      const result = await generateMonthlyInvoices(organizationId, month, auth.viewer.email);
      if (result.created.length) await auth.audit('Monthly invoices generated', organizationId, { month, numbers: result.created.map((c) => c.number) });
      if (!result.created.length) return NextResponse.json({ error: result.skipped.map((s) => s.reason).join(' ') || 'Nothing to bill.' }, { status: 400 });
      return NextResponse.json(result, { status: 201 });
    }
    const result = await generateSubscriptionInvoices(month, auth.viewer.email);
    await auth.audit('Subscription invoices generated', null, { month, created: result.created.length, skipped: result.skipped.length });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    if (error instanceof InvoiceInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
