import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { listMyProducts } from '@/lib/productManagerStore';
import { getProductCardStats } from '@/lib/product360';
import { apiErrorResponse } from '@/lib/apiError';

// Card figures for the viewer's own products.
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const mine = await listMyProducts(viewer.userId);
    return NextResponse.json(await getProductCardStats(mine.map((p) => p.id)));
  } catch (error) {
    return apiErrorResponse(error);
  }
}
