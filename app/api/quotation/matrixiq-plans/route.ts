import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { publicPricingCatalog } from '@/lib/publicPricing';

// MatrixIQ plans for the quotation builder — the same plans, billing rules and
// GST the public /pricing page uses, edited in Platform → Plans & pricing. The
// estimator prices them with the shared subscription calculator.
export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const catalog = await publicPricingCatalog();
  return NextResponse.json({ plans: catalog.plans, tiers: catalog.tiers, annualDiscountPct: catalog.annualDiscountPct });
}
