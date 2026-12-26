import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { canAccessProject, findProjectById } from '@/lib/projectStore';
import { productInteriorUsage } from '@/lib/imd/catalogStore';

// Product 360 → Interior: catalogue entries linked to this product and the
// designs (on projects the viewer can see) that use them.
export async function GET(request: NextRequest, { params }: { params: Promise<{ productId: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { productId } = await params;
  try {
    const usage = await productInteriorUsage(productId);
    const visible: typeof usage.designs = [];
    const seen = new Map<string, boolean>();
    for (const d of usage.designs) {
      if (!seen.has(d.project_id)) {
        const p = await findProjectById(d.project_id);
        seen.set(d.project_id, !!p && (await canAccessProject(viewer.username, p)));
      }
      if (seen.get(d.project_id)) visible.push(d);
    }
    return NextResponse.json({ items: usage.items, designs: visible });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
