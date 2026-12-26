import { NextRequest, NextResponse } from 'next/server';
import { platformRoute } from '@/lib/platform/routeAuth';
import { isUuid } from '@/lib/db';
import { setQuoteRequestStatus } from '@/lib/platform/quoteRequestStore';
import { createQuote, listQuotes, loadPricingCatalog, parseQuoteInput, priceQuote, PricingInputError } from '@/lib/platform/subscriptionStore';

// Subscription quotations (Platform → Plans → Quotations): standard and
// enterprise. The breakdown is worked out here by the one calculator and
// stored with the quotation, so a later price change never alters it.
export async function GET(request: NextRequest) {
  const auth = await platformRoute(request, 'viewOrganizations');
  if (auth instanceof NextResponse) return auth;
  return NextResponse.json({ quotes: await listQuotes() });
}

export async function POST(request: NextRequest) {
  const auth = await platformRoute(request, 'manageBilling');
  if (auth instanceof NextResponse) return auth;
  try {
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const input = parseQuoteInput(body);
    const price = priceQuote(await loadPricingCatalog(), input);
    // A quotation states a final price: everything that needs a person must be agreed first.
    if (price.requiresQuote) return NextResponse.json({ error: price.quoteReasons.join(' ') }, { status: 400 });
    const quote = await createQuote(input, price, auth.viewer.email);
    // Made from a quotation request (pricing page): mark it quoted and link it.
    if (typeof body.requestId === 'string' && isUuid(body.requestId)) {
      await setQuoteRequestStatus(body.requestId, 'quoted', auth.viewer.email, quote.id).catch((error) =>
        console.warn('[quotes] request not linked', error instanceof Error ? error.message : error)
      );
    }
    await auth.audit('Subscription quotation created', input.organizationId, { number: quote.number, customer: input.customerName, plan: input.planId, total: quote.total });
    return NextResponse.json({ quote }, { status: 201 });
  } catch (error) {
    if (error instanceof PricingInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
