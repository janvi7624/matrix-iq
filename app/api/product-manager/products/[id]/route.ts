import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { isUuid } from '@/lib/db';
import { listMyProducts } from '@/lib/productManagerStore';
import { getProduct360 } from '@/lib/product360';
import { apiErrorResponse } from '@/lib/apiError';

// Product 360 — the product's manager, or a privileged role, only.
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Product not found' }, { status: 404 });
  try {
    if (!viewer.isPrivileged) {
      const mine = await listMyProducts(viewer.userId);
      if (!mine.some((p) => p.id === id)) return NextResponse.json({ error: 'Forbidden — not your product' }, { status: 403 });
    }
    const data = await getProduct360(id);
    if (!data) return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    return NextResponse.json(data);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
