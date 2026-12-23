import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { listMyProducts, listTeamProducts } from '@/lib/productManagerStore';
import { getProductCardStats } from '@/lib/product360';
import { apiErrorResponse } from '@/lib/apiError';

// Card figures for every product the viewer may see on "My Products" —
// their own, plus the ones their department's managers own if the viewer is
// a department head. One call for both, because the grid needs figures the
// moment the viewer flips to the Team scope and a second round trip there
// would show a grid of zeroes first.
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const [mine, team] = await Promise.all([listMyProducts(viewer.userId), listTeamProducts(viewer.userId)]);
    const ids = [...new Set([...mine, ...team].map((p) => p.id))];
    return NextResponse.json(await getProductCardStats(ids));
  } catch (error) {
    return apiErrorResponse(error);
  }
}
