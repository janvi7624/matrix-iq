import { NextRequest, NextResponse } from 'next/server';
import { platformRoute } from '@/lib/platform/routeAuth';
import { isUuid } from '@/lib/db';
import { ModulePricingError } from '@/lib/platform/modulePricing';
import { installedFor } from '@/lib/platform/installationCharge';
import { loadModulePricing } from '@/lib/platform/modulePricingStore';
import { parseModuleQuote, priceModuleQuote } from '@/lib/platform/moduleQuote';
import { markRequestQuoted } from '@/lib/platform/quoteRequestStore';
import { createQuote, listQuotes } from '@/lib/platform/subscriptionStore';

// Subscription quotations (Platform → Pricing → Quotations): modules, users
// and storage at today's prices, plus agreed extra charges. Priced here by the
// one calculator and stored with the quotation, so a later price change never
// alters it.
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
    const catalog = await loadModulePricing();
    const input = parseModuleQuote(catalog, body);
    const price = priceModuleQuote(catalog, input, input.organizationId ? await installedFor(input.organizationId) : []);
    const quote = await createQuote(input, price, auth.viewer.email);
    // Made from a subscription request: mark it quoted and link it.
    if (typeof body.requestId === 'string' && isUuid(body.requestId)) {
      await markRequestQuoted(body.requestId, auth.viewer.email, quote.id).catch((error) =>
        console.warn('[quotes] request not linked', error instanceof Error ? error.message : error)
      );
    }
    await auth.audit('Subscription quotation created', input.organizationId, { number: quote.number, customer: input.customerName, modules: input.selection.modules, users: price.bill.users.count, total: quote.total });
    return NextResponse.json({ quote }, { status: 201 });
  } catch (error) {
    if (error instanceof ModulePricingError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
