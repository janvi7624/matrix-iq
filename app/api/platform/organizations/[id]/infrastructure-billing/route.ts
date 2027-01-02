import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { findOrganization } from '@/lib/platform/store';
import { previewSubscription } from '@/lib/platform/billing';
import { getInfraBilling, saveInfraBilling } from '@/lib/platform/infraBilling';
import { billBreakdown, parseInfraBillingInput } from '@/lib/platform/infraBillingRules';
import { InvoiceInputError } from '@/lib/platform/invoiceRules';

// How one organization's infrastructure is charged, and what its next monthly
// invoices would contain, split by component (docs/enterprise-saas-audit.md
// §16). Money only: no host, credential or secret passes through here.
// Billing roles only (owner, admin, billing).

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageBilling');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  if (!isUuid(id) || !(await findOrganization(id))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const preview = await previewSubscription(id);
  if (!preview) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const { charges, billing } = preview.infrastructure;
  const separate = charges.target === 'separate' ? charges.lines : [];
  const lines = preview.installation ? [...preview.lines, preview.installation] : preview.lines;
  return NextResponse.json({
    billing,
    preview: {
      subscription: { lines, breakdown: billBreakdown(lines), notBilled: preview.notBilled },
      separate: { lines: separate, breakdown: billBreakdown(separate) },
      infrastructureIncluded: charges.included,
      problem: charges.problem
    }
  });
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageBilling');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const org = isUuid(id) ? await findOrganization(id) : null;
  if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (org.status === 'deleted') return NextResponse.json({ error: 'Deleted organizations are read-only.' }, { status: 409 });
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const expectedVersion = typeof body.version === 'number' && Number.isInteger(body.version) && body.version >= 0 ? body.version : null;
  if (expectedVersion === null) return NextResponse.json({ error: 'Reload and try again.' }, { status: 400 });
  try {
    const input = parseInfraBillingInput(body);
    const before = await getInfraBilling(id);
    const saved = await saveInfraBilling(id, input, expectedVersion, auth.viewer.email);
    await auth.audit('Infrastructure billing saved', id, {
      from: { mode: before.mode, monthlyAmount: before.monthlyAmount, maintenanceMonthly: before.maintenanceMonthly },
      to: input,
      version: saved.version
    });
    return NextResponse.json({ billing: saved });
  } catch (error) {
    if (error instanceof InvoiceInputError) return NextResponse.json({ error: error.message }, { status: error.message.startsWith('Someone else') ? 409 : 400 });
    throw error;
  }
}
