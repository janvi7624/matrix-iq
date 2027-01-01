import { NextRequest, NextResponse } from 'next/server';
import { publicModulePricing } from '@/lib/publicPricing';
import { getViewerContext } from '@/lib/viewerContext';

// What MatrixIQ modules, users and storage cost, for the sales quotation
// builder: the same catalog the public /pricing page shows (Platform → Pricing).
export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const catalog = await publicModulePricing();
  if (!catalog) return NextResponse.json({ error: 'Module prices can’t be read right now.' }, { status: 503 });
  return NextResponse.json({ catalog });
}
