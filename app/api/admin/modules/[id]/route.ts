import { NextRequest, NextResponse } from 'next/server';
import { listModuleConfigs, managersNeedTheRole, updateModuleConfig } from '@/lib/moduleConfigStore';
import { listDepartments } from '@/lib/departmentStore';
import { listRoles } from '@/lib/roleStore';
import { UserRole } from '@/lib/types';
import { apiErrorResponse } from '@/lib/apiError';
import { requireAdminAreaViewer } from '@/lib/adminRouteViewer';

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireAdminAreaViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  try {
    const patch: Record<string, unknown> = {};
    if (typeof body.label === 'string') patch.label = body.label.trim();
    if (typeof body.desc === 'string') patch.desc = body.desc.trim();
    if (typeof body.icon === 'string') patch.icon = body.icon.trim();
    if (typeof body.section === 'string') patch.section = body.section.trim();
    if (typeof body.enabled === 'boolean') patch.enabled = body.enabled;
    if (typeof body.order === 'number') patch.order = body.order;
    if (Array.isArray(body.visibleToRoles)) {
      const validKeys = new Set((await listRoles()).map((r) => r.key));
      const next: UserRole[] = body.visibleToRoles.filter((r: unknown): r is UserRole => validKeys.has(r as string));
      patch.visibleToRoles = next;
      // HR, Accounts, TMS and AI modules are closed to managers unless their
      // role is on this list, so a manager must not add it. Unchanged is fine.
      if (viewer.role !== 'admin' && viewer.role !== 'superadmin') {
        const current = (await listModuleConfigs()).find((m) => m.id === id);
        const same = current && next.every((r) => current.visibleToRoles.includes(r)) && current.visibleToRoles.every((r) => next.includes(r) || !validKeys.has(r));
        if (current && !same && managersNeedTheRole(current.key)) {
          return NextResponse.json({ error: 'Only an Admin or Super Admin can change which roles see this module' }, { status: 403 });
        }
      }
    }

    if (Array.isArray(body.visibleToDepartments)) {
      // Names of this organization's departments (empty = every department).
      // A name the module already lists is kept even if that department has
      // since gone, so saving another field never silently widens access.
      const current = (await listModuleConfigs()).find((m) => m.id === id);
      const allowed = new Set([...(await listDepartments()).map((d) => d.name), ...(current?.visibleToDepartments ?? [])]);
      patch.visibleToDepartments = [...new Set(body.visibleToDepartments.filter((d: unknown): d is string => typeof d === 'string' && allowed.has(d)))];
    }

    const updated = await updateModuleConfig(id, patch);
    if (!updated) return NextResponse.json({ error: 'Module not found' }, { status: 404 });
    return NextResponse.json(updated);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
