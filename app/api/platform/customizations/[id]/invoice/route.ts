import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { getCustomization, invoiceCustomization } from '@/lib/platform/customizationStore';
import { CustomizationInputError } from '@/lib/platform/customizationRules';
import { InvoiceInputError } from '@/lib/platform/billing';

// Drafts the one-time invoice: the whole fee, or { milestoneId }. Billing
// permission, since it creates an invoice.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageBilling');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const r = isUuid(id) ? await getCustomization(id) : null;
  if (!r) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const milestoneId = typeof body.milestoneId === 'string' && isUuid(body.milestoneId) ? body.milestoneId : null;
  const dueDate = typeof body.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.dueDate) ? body.dueDate : null;
  try {
    const invoice = await invoiceCustomization(id, milestoneId, dueDate, { type: 'platform', name: auth.viewer.email });
    await auth.audit('Customization invoiced', r.organizationId, { id, number: r.number, invoice: invoice.number, total: invoice.total, milestoneId });
    return NextResponse.json({ invoice }, { status: 201 });
  } catch (error) {
    if (error instanceof CustomizationInputError || error instanceof InvoiceInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
