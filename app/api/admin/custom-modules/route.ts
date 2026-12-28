import { NextRequest, NextResponse } from 'next/server';
import { createCustomModule, listCustomModules, CustomModuleInput } from '@/lib/customModuleStore';
import { parseFields } from '@/lib/customModuleFields';
import { apiErrorResponse } from '@/lib/apiError';
import { requireAdminAreaViewer } from '@/lib/adminRouteViewer';

// Base auth + admin/superadmin/manager gating happens in proxy.ts (matcher: /api/admin/:path*).
export async function GET(request: NextRequest) {
  const viewer = await requireAdminAreaViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  try {
    const modules = await listCustomModules();
    return NextResponse.json(modules);
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  const viewer = await requireAdminAreaViewer(request);
  if (viewer instanceof NextResponse) return viewer;

  const body = await request.json().catch(() => null);
  if (!body || typeof body.name !== 'string' || !body.name.trim()) {
    return NextResponse.json({ error: 'Module name is required' }, { status: 400 });
  }

  try {
    const input: CustomModuleInput = {
      name: body.name.trim(),
      icon: typeof body.icon === 'string' ? body.icon.trim() : 'wrench',
      section: typeof body.section === 'string' ? body.section.trim() : 'Custom Modules',
      fields: parseFields(body.fields),
      requiresApproval: Boolean(body.requiresApproval),
      approverRole: body.approverRole || '',
      enabled: body.enabled !== false
    };
    const module_ = await createCustomModule(input, viewer.username);
    return NextResponse.json(module_, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
