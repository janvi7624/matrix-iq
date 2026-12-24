import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { getProductOversight, listMyProducts } from '@/lib/productManagerStore';
import { getProductCardStats } from '@/lib/product360';
import { apiErrorResponse } from '@/lib/apiError';

// Card figures for every product the viewer may see on "My Products": their
// own, plus whatever oversight gives them — their department's products as
// its head, or every product in the organization if they hold a privileged
// role. One call covering both, because the grid needs figures the moment
// the viewer flips scope; a second round trip there would show a grid of
// zeroes first.
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const [mine, oversight] = await Promise.all([listMyProducts(viewer.userId), getProductOversight(viewer.userId, viewer.isPrivileged)]);
    const ids = [...new Set([...mine, ...oversight.products].map((p) => p.id))];
    return NextResponse.json(await getProductCardStats(ids));
  } catch (error) {
    return apiErrorResponse(error);
  }
}
