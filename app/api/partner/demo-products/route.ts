import { NextRequest, NextResponse } from 'next/server';
import { getPartnerViewer } from '@/lib/partnerContext';
import { catalogForRequest } from '@/lib/builtinCatalog';
import { listOverrides } from '@/lib/productOverrideStore';
import { buildDemoCatalog } from '@/lib/domainProducts';
import { apiErrorResponse } from '@/lib/apiError';

// Product and model NAMES only — partners never receive the price list.
export async function GET(request: NextRequest) {
  const viewer = await getPartnerViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const [catalog, overrides] = await Promise.all([catalogForRequest(), listOverrides()]);
    return NextResponse.json(buildDemoCatalog(catalog, overrides, []));
  } catch (error) {
    return apiErrorResponse(error);
  }
}
