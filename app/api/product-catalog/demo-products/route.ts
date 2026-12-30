import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { catalogForRequest } from '@/lib/builtinCatalog';
import { listOverrides } from '@/lib/productOverrideStore';
import { listActiveProducts } from '@/lib/productStore';
import { buildDemoCatalog } from '@/lib/domainProducts';
import { apiErrorResponse } from '@/lib/apiError';

// Product and model NAMES only (no prices) for the demo and site visit forms.
export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const [catalog, overrides] = await Promise.all([catalogForRequest(), listOverrides()]);
    // An organization without the built-in list sells from its Product Master.
    const own = catalog.starter ? [] : (await listActiveProducts()).map((p) => p.name);
    return NextResponse.json(buildDemoCatalog(catalog, overrides, own));
  } catch (error) {
    return apiErrorResponse(error);
  }
}
