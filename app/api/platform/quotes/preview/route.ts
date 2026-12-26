import { NextRequest, NextResponse } from 'next/server';
import { platformRoute } from '@/lib/platform/routeAuth';
import { priceToJson } from '@/lib/platform/subscriptionPricing';
import { loadPricingCatalog, parseQuoteInput, priceQuote, PricingInputError } from '@/lib/platform/subscriptionStore';

// The quotation builder's live breakdown — the same calculation as saving it, without saving.
export async function POST(request: NextRequest) {
  const auth = await platformRoute(request, 'manageBilling');
  if (auth instanceof NextResponse) return auth;
  try {
    const raw = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const input = parseQuoteInput({ customerName: 'Preview', ...raw });
    return NextResponse.json(priceToJson(priceQuote(await loadPricingCatalog(), input)));
  } catch (error) {
    if (error instanceof PricingInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
