import { NextRequest, NextResponse } from 'next/server';
import { parseQuoteSelection, priceToJson } from '@/lib/platform/subscriptionPricing';
import { loadPricingCatalog, PricingInputError, quoteSelection } from '@/lib/platform/subscriptionStore';

// The live price summary on the public /pricing page. The browser sends only
// what was chosen — plan id, employees, cycle, add-on keys; every price is
// looked up and worked out here by the one subscription calculator. Only
// public, active plans and offered feature add-ons can be priced.
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const selection = parseQuoteSelection(await request.json().catch(() => null));
  if ('error' in selection) return NextResponse.json({ error: selection.error }, { status: 400 });
  try {
    const catalog = await loadPricingCatalog();
    return NextResponse.json(priceToJson(quoteSelection(catalog, selection, true)), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof PricingInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error('[pricing] public quote failed', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'Could not work out the price. Please try again.' }, { status: 500 });
  }
}
