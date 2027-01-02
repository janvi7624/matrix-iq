import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { ModulePricingError, parseModuleSelection, priceModules, type ModuleBill } from '@/lib/platform/modulePricing';
import { installedFor } from '@/lib/platform/installationCharge';
import { loadModulePricing } from '@/lib/platform/modulePricingStore';
import { activateSubscription } from '@/lib/platform/moduleSubscription';
import { findQuoteRequest } from '@/lib/platform/quoteRequestStore';
import { parseDiscount, type PriceDiscount } from '@/lib/platform/subscriptionPricing';
import { listSubscriptionHistory, previewRenewal, PricingInputError, renewOrganization } from '@/lib/platform/subscriptionStore';

// An organization's subscription: its history, and renewal onto today's list
// prices (a deliberate step — list-price changes never reprice it on their own).
//   GET   history + what renewing would change
//   POST  { action: 'renew', note? } — audited, recorded in the history
//   PUT   { requestId } turns on a customer's request at the price it was sent
//         with; { selection, discount? } sets a subscription priced here now.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageOrganizations');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const [history, renewal] = await Promise.all([listSubscriptionHistory(id, 100), previewRenewal(id)]);
  return NextResponse.json({ history, renewal });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageOrganizations');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = await request.json().catch(() => null);
  if (body?.action !== 'renew') return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  try {
    const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 500) : '';
    const result = await renewOrganization(id, auth.viewer.email, note);
    await auth.audit('Subscription renewed at list prices', id, {
      plan: result.before.planId,
      monthlyBefore: result.before.currentMonthly,
      monthlyAfter: result.before.renewedMonthly,
      lockBefore: result.before.lock,
      lockAfter: result.lock
    });
    return NextResponse.json({ ok: true, monthlyBefore: result.before.currentMonthly, monthlyAfter: result.before.renewedMonthly });
  } catch (error) {
    if (error instanceof PricingInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageOrganizations');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = await request.json().catch(() => null);
  const requestId = typeof body?.requestId === 'string' ? body.requestId : null;
  try {
    let bill: ModuleBill;
    let discount: PriceDiscount | null = null;
    if (requestId) {
      const row = isUuid(requestId) ? await findQuoteRequest(requestId) : null;
      if (!row?.pricing) return NextResponse.json({ error: 'Request not found.' }, { status: 404 });
      // An organization's own request can only ever be turned on for that organization.
      if (row.organization_id && row.organization_id !== id) return NextResponse.json({ error: 'This request belongs to another organization.' }, { status: 400 });
      bill = row.pricing;
    } else {
      try {
        discount = parseDiscount(body?.discount);
      } catch (error) {
        throw new ModulePricingError(error instanceof Error ? error.message : 'Check the discount.');
      }
      const catalog = await loadModulePricing();
      bill = priceModules(catalog, parseModuleSelection(catalog, body?.selection), discount, await installedFor(id));
    }
    const result = await activateSubscription({ orgId: id, bill, by: auth.viewer.email, requestId, discount });
    await auth.audit('Module subscription activated', id, {
      request: requestId, from: result.from, monthlySubtotal: bill.monthlySubtotal, total: bill.total, cycle: bill.cycle,
      users: bill.users.count, storageGb: bill.storage.gb, hosting: bill.hosting, installation: bill.installation?.amount, turnedOn: result.on, turnedOff: result.off, discount
    });
    return NextResponse.json({ ok: true, total: bill.total });
  } catch (error) {
    if (error instanceof ModulePricingError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
