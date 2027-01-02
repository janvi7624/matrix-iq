import { NextRequest, NextResponse } from 'next/server';
import { createRole, listRoles } from '@/lib/roleStore';
import { canViewRole } from '@/lib/permissions';
import { RolePermissions } from '@/lib/types';
import { apiErrorResponse } from '@/lib/apiError';
import { requireAdminAreaViewer } from '@/lib/adminRouteViewer';

function parsePermissions(body: unknown): RolePermissions | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const b = body as Record<string, unknown>;
  const modules: RolePermissions['modules'] = {};
  if (b.modules && typeof b.modules === 'object') {
    for (const [key, value] of Object.entries(b.modules as Record<string, unknown>)) {
      if (value && typeof value === 'object') {
        const set: RolePermissions['modules'][string] = {};
        for (const [action, flag] of Object.entries(value as Record<string, unknown>)) {
          if (typeof flag === 'boolean') set[action as keyof typeof set] = flag;
        }
        modules[key] = set;
      }
    }
  }
  return {
    modules,
    manageSettings: !!b.manageSettings,
    manageUsers: !!b.manageUsers,
    manageRoles: !!b.manageRoles,
    manageDepartments: !!b.manageDepartments,
    viewAllDepartments: !!b.viewAllDepartments
  };
}

// Base auth + admin-area gating happens in proxy.ts (matcher: /api/admin/:path*).
// The superadmin role itself is additionally hidden from every non-superadmin
// viewer here — same canViewRole() rule that already hides superadmin
// accounts everywhere else (lib/permissions.ts) — so it can't be seen,
// selected, or (via the [id] route's PATCH guard) edited through Role
// Management, Module Manager, Custom Modules, or the user role picker, all of
// which source their role list from this one endpoint.
export async function GET(request: NextRequest) {
  try {
    const viewer = await requireAdminAreaViewer(request, { departmentHead: true });
    if (viewer instanceof NextResponse) return viewer;
    const roles = await listRoles();
    const visible = roles.filter((r) => canViewRole(viewer.role, r.key));
    return NextResponse.json(visible);
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  // Not managers: whoever edits roles can give themselves any access.
  const viewer = await requireAdminAreaViewer(request, { adminOnly: 'Only an Admin or Super Admin can change roles' });
  if (viewer instanceof NextResponse) return viewer;

  const body = await request.json().catch(() => null);
  const label = typeof body?.label === 'string' ? body.label.trim() : '';
  if (!label) return NextResponse.json({ error: 'Role name is required' }, { status: 400 });

  try {
    const role = await createRole(
      {
        label,
        description: typeof body?.description === 'string' ? body.description.trim() : '',
        isPrivileged: !!body?.isPrivileged,
        permissions: parsePermissions(body?.permissions)
      },
      viewer.username
    );
    return NextResponse.json(role, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
