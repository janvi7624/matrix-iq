import { NextRequest, NextResponse } from 'next/server';
import { listModuleConfigs } from '@/lib/moduleConfigStore';
import { apiErrorResponse } from '@/lib/apiError';
import { requireAdminAreaViewer } from '@/lib/adminRouteViewer';

// Base auth + admin/superadmin/manager gating happens in proxy.ts (matcher: /api/admin/:path*).
export async function GET(request: NextRequest) {
  const viewer = await requireAdminAreaViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  try {
    const modules = await listModuleConfigs();
    return NextResponse.json(modules);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
