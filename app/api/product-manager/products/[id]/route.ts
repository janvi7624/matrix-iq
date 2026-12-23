import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { isUuid } from '@/lib/db';
import { listMyProducts, listTeamProducts } from '@/lib/productManagerStore';
import { getProduct360 } from '@/lib/product360';
import { apiErrorResponse } from '@/lib/apiError';

// Product 360 — the product's manager, the head of the department that
// manager sits in, or a privileged role. Read-only for all of them: this
// route has no mutating method, so opening a team product's 360 can show a
// department head everything and change nothing.
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Product not found' }, { status: 404 });
  try {
    if (!viewer.isPrivileged) {
      const mine = await listMyProducts(viewer.userId);
      // listTeamProducts is only consulted when the product isn't the
      // viewer's own — for the ordinary Product Manager, who heads no
      // department, that second query never runs.
      const allowed = mine.some((p) => p.id === id) || (await listTeamProducts(viewer.userId)).some((p) => p.id === id);
      if (!allowed) return NextResponse.json({ error: 'Forbidden — not your product' }, { status: 403 });
    }
    const data = await getProduct360(id);
    if (!data) return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    return NextResponse.json(data);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
