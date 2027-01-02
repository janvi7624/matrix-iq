import { NextRequest, NextResponse } from 'next/server';
import { listEntitledModuleConfigs } from '@/lib/moduleConfigStore';
import { apiErrorResponse } from '@/lib/apiError';
import { requireAdminAreaViewer } from '@/lib/adminRouteViewer';

// Module Manager and Role Management: only the modules this organization has.
// Saving from this list must leave what is stored for the other modules alone.
//
// Base auth + admin/superadmin/manager gating happens in proxy.ts (matcher: /api/admin/:path*).
export async function GET(request: NextRequest) {
  const viewer = await requireAdminAreaViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  try {
    const modules = await listEntitledModuleConfigs();
    return NextResponse.json(modules);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
