import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { pricedCatalogForRequest } from '@/lib/builtinCatalog';
import { apiErrorResponse } from '@/lib/apiError';

// Any signed-in employee — the built-in product list of THEIR organization
// (empty unless it is NANTA or has the starter catalogue), for the quotation
// calculators, the PO Register and the Product Catalog editor.
export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    return NextResponse.json(await pricedCatalogForRequest());
  } catch (error) {
    return apiErrorResponse(error);
  }
}
