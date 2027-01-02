import { NextRequest, NextResponse } from 'next/server';
import { findDepartmentById, listDepartments } from '@/lib/departmentStore';
import { listEntitledModuleConfigs, setDepartmentModules } from '@/lib/moduleConfigStore';
import { apiErrorResponse } from '@/lib/apiError';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';
import { requireAdminAreaViewer } from '@/lib/adminRouteViewer';

// Department Master → "Features": which of the organization's modules this
// department's employees can see. The same visibleToDepartments list Module Manager edits per
// module, seen from the department's side. Base auth + admin-area gating
// happens in proxy.ts (matcher: /api/admin/:path*).

const isKeyList = (value: unknown): value is string[] => Array.isArray(value) && value.every((k) => typeof k === 'string');

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireAdminAreaViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const { id } = await params;
  try {
    const department = await findDepartmentById(id);
    if (!department) return NextResponse.json({ error: 'Department not found' }, { status: 404 });
    const modules = (await listEntitledModuleConfigs()).map((m) => ({
      key: m.key,
      label: m.label,
      section: m.section,
      enabled: m.enabled,
      visible: !m.visibleToDepartments?.length || m.visibleToDepartments.includes(department.name),
      allDepartments: !m.visibleToDepartments?.length
    }));
    return NextResponse.json({ department: { id: department.id, name: department.name }, modules });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireAdminAreaViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const { id } = await params;
  const body = await request.json().catch(() => null);
  // Both lists are spelled out so a module the dialog didn't show is never changed.
  if (!isKeyList(body?.show) || !isKeyList(body?.hide)) {
    return NextResponse.json({ error: 'Could not read the chosen features. Reload the page and try again.' }, { status: 400 });
  }
  const { show, hide } = body as { show: string[]; hide: string[] };
  try {
    const department = await findDepartmentById(id);
    if (!department) return NextResponse.json({ error: 'Department not found' }, { status: 404 });
    const allDepartments = (await listDepartments()).map((d) => d.name);
    const result = await setDepartmentModules(department.name, { show, hide }, allDepartments);
    await logAudit({
      by: viewer.username,
      role: viewer.role,
      entityType: 'department',
      entityId: department.id,
      action: `Features for ${department.name} updated (${show.length} visible, ${hide.length} hidden)`,
      previousStatus: '',
      newStatus: '',
      ip: getClientIp(request)
    });
    return NextResponse.json(result);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
