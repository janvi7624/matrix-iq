import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { getProductManagerBreakdown, ProductManagerBucket } from '@/lib/productManagerStore';
import { apiErrorResponse } from '@/lib/apiError';

// The quotation lines behind one Product Manager's Pending / Won / Lost
// figure on Administration → Product Managers. Same admin-only gate as the
// rollup list it drills into (../../route.ts).
const PRODUCT_MANAGER_ADMIN_ROLES: string[] = ['superadmin', 'admin'];
const BUCKETS: ProductManagerBucket[] = ['pending', 'won', 'lost'];

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!PRODUCT_MANAGER_ADMIN_ROLES.includes(viewer.role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { id } = await params;
  const bucket = request.nextUrl.searchParams.get('bucket') as ProductManagerBucket;
  if (!BUCKETS.includes(bucket)) return NextResponse.json({ error: 'bucket must be pending, won or lost' }, { status: 400 });

  try {
    return NextResponse.json(await getProductManagerBreakdown(id, bucket));
  } catch (error) {
    return apiErrorResponse(error);
  }
}
