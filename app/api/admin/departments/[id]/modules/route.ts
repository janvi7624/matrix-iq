import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/auth';
import { findDepartmentById, listDepartments } from '@/lib/departmentStore';
import { listModuleConfigs, setDepartmentModules } from '@/lib/moduleConfigStore';
import { apiErrorResponse } from '@/lib/apiError';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';

// Department Master → "Features": which modules this department's employees
// can see. The same visibleToDepartments list Module Manager edits per
// module, seen from the department's side. Base auth + admin-area gating
// happens in proxy.ts (matcher: /api/admin/:path*).

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  try {
    const department = await findDepartmentById(id);
    if (!department) return NextResponse.json({ error: 'Department not found' }, { status: 404 });
    const modules = (await listModuleConfigs()).map((m) => ({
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
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (!body || !Array.isArray(body.keys) || !body.keys.every((k: unknown) => typeof k === 'string')) {
    return NextResponse.json({ error: 'keys must be a list of module keys' }, { status: 400 });
  }
  try {
    const department = await findDepartmentById(id);
    if (!department) return NextResponse.json({ error: 'Department not found' }, { status: 404 });
    const known = new Set((await listModuleConfigs()).map((m) => m.key));
    const keys = (body.keys as string[]).filter((k) => known.has(k));
    const allDepartments = (await listDepartments()).map((d) => d.name);
    const result = await setDepartmentModules(department.name, keys, allDepartments);
    await logAudit({
      by: session.username,
      role: session.role,
      entityType: 'department',
      entityId: department.id,
      action: `Features for ${department.name} updated (${keys.length} visible)`,
      previousStatus: '',
      newStatus: '',
      ip: getClientIp(request)
    });
    return NextResponse.json(result);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
