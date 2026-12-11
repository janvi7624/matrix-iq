import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { publicPricingPlans } from '@/lib/publicPricing';

// MatrixIQ plans for the quotation builder — the same list the public
// /pricing page shows, edited in Platform → Plans & pricing.
export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json(await publicPricingPlans());
}
