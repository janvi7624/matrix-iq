import { NextRequest, NextResponse } from 'next/server';
import { getAppConfig, updateAppConfig } from '@/lib/appConfigStore';
import { apiErrorResponse } from '@/lib/apiError';
import { requireAdminAreaViewer } from '@/lib/adminRouteViewer';
import { NUMBER_SERIES, numberPrefixError } from '@/lib/numberSeries';
import { listOrgScreensOn } from '@/lib/moduleConfigStore';

// Base auth + admin/superadmin/manager gating happens in proxy.ts (matcher: /api/admin/:path*).
export async function GET(request: NextRequest) {
  const viewer = await requireAdminAreaViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  try {
    // screens: which modules the organization has, so the page shows only their settings.
    const [config, screens] = await Promise.all([getAppConfig(), listOrgScreensOn()]);
    return NextResponse.json({ ...config, screens });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function PATCH(request: NextRequest) {
  const viewer = await requireAdminAreaViewer(request);
  if (viewer instanceof NextResponse) return viewer;

  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  // Refused rather than quietly dropped: the admin must not believe a prefix
  // is in use when it is not.
  for (const { key, label } of NUMBER_SERIES) {
    const value = body.numberSeries?.[key];
    const problem = typeof value === 'string' ? numberPrefixError(key, value) : '';
    if (problem) return NextResponse.json({ error: `${label} prefix: ${problem}` }, { status: 400 });
  }

  try {
    const updated = await updateAppConfig(body, viewer.username);
    return NextResponse.json(updated);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
