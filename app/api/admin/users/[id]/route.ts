import { NextRequest, NextResponse } from 'next/server';
import { deleteUser, findUserById, isLastTopAdmin, updateUser } from '@/lib/userStore';
import { listActiveRoles } from '@/lib/roleStore';
import { UserRole, UserStatus } from '@/lib/types';
import { apiErrorResponse } from '@/lib/apiError';
import { resolveUserAdminAuthority, canActOnRole } from '@/lib/userAdminScope';
import { canViewRole } from '@/lib/permissions';
import { SUPERADMIN_NOT_ASSIGNABLE } from '@/lib/orgTopRole';
import { requireAdminAreaViewer } from '@/lib/adminRouteViewer';

// Base auth + admin/superadmin gating happens in proxy.ts (matcher: /api/admin/:path*),
// including a blanket "DELETE under /api/admin requires the top admin" rule.
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireAdminAreaViewer(request, { departmentHead: true });
  if (viewer instanceof NextResponse) return viewer;

  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  try {
    const existing = await findUserById(id);
    if (!existing) return NextResponse.json({ error: 'User not found' }, { status: 404 });
    // Superadmin accounts are invisible to every other role — a generic
    // "not found" here, not a 403, so a non-superadmin can't even confirm
    // this id belongs to a superadmin account (see lib/permissions.ts's
    // canViewRole).
    if (!canViewRole(viewer.role, existing.role)) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    // Department-only below admin (lib/userAdminScope.ts): the departments
    // this person manages, never a personal direct report elsewhere.
    const authority = await resolveUserAdminAuthority(viewer);
    if (!authority.seesOrgWide && !authority.scopedUserIds!.includes(id)) {
      return NextResponse.json({ error: 'Forbidden — outside your department' }, { status: 403 });
    }

    const activeRoles = await listActiveRoles();
    const role: UserRole | undefined = activeRoles.some((r) => r.key === body.role) ? body.role : undefined;
    const VALID_STATUSES: UserStatus[] = ['active', 'inactive'];
    const status: UserStatus | undefined = VALID_STATUSES.includes(body.status) ? body.status : undefined;

    if (!authority.adminTier) {
      if (existing.id === viewer.userId) {
        return NextResponse.json({ error: 'Ask an Admin to change your own account' }, { status: 403 });
      }
      // Peers and seniors (Admin / Manager / any admin-panel role) are an
      // Admin's to edit, not a department head's.
      if (!canActOnRole(authority, existing.role)) {
        return NextResponse.json({ error: 'Only an Admin can edit an Admin or Manager account' }, { status: 403 });
      }
      if (role && role !== existing.role && !authority.assignableRoleKeys.includes(role)) {
        return NextResponse.json({ error: 'Only an Admin can grant Admin, Manager or other admin-panel roles' }, { status: 403 });
      }
      const nextDepartment = typeof body.department === 'string' ? body.department.trim() : undefined;
      if (nextDepartment !== undefined && nextDepartment !== existing.department && !authority.managedDepartmentNames.includes(nextDepartment)) {
        return NextResponse.json({ error: 'You can only move people into a department you manage' }, { status: 403 });
      }
    }

    // Nobody is promoted to Super Admin; saving the one that exists is fine.
    if (role === 'superadmin' && existing.role !== 'superadmin') {
      return NextResponse.json({ error: SUPERADMIN_NOT_ASSIGNABLE }, { status: 403 });
    }

    if (role && role !== existing.role && (await isLastTopAdmin(existing))) {
      return NextResponse.json({ error: 'This is the only top admin account left, so its role cannot be changed' }, { status: 400 });
    }
    if (status === 'inactive' && (await isLastTopAdmin(existing))) {
      return NextResponse.json({ error: 'This is the only top admin account left, so it cannot be deactivated' }, { status: 400 });
    }
    if (typeof body.password === 'string' && body.password && body.password.length < 6) {
      return NextResponse.json({ error: 'Password must be at least 6 characters' }, { status: 400 });
    }

    const updated = await updateUser(id, {
      name: typeof body.name === 'string' ? body.name.trim() : undefined,
      phone: typeof body.phone === 'string' ? body.phone.trim() : undefined,
      email: typeof body.email === 'string' ? body.email.trim() : undefined,
      employeeId: typeof body.employeeId === 'string' ? body.employeeId.trim() : undefined,
      department: typeof body.department === 'string' ? body.department.trim() : undefined,
      designation: typeof body.designation === 'string' ? body.designation.trim() : undefined,
      // '' is meaningful here — it clears the override back to the department
      // manager — so an empty string is passed through rather than treated as
      // 'not supplied'. updateUser validates and stores NULL for it.
      reportingManagerId: typeof body.reportingManagerId === 'string' ? body.reportingManagerId.trim() : undefined,
      role,
      status,
      password: typeof body.password === 'string' && body.password ? body.password : undefined,
      passwordChangeInitiatedBy: 'admin'
    });

    return NextResponse.json(updated);
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireAdminAreaViewer(request, { topAdminOnly: true });
  if (viewer instanceof NextResponse) return viewer;
  try {
    const { id } = await params;
    const existing = await findUserById(id);
    if (!existing) return NextResponse.json({ error: 'User not found' }, { status: 404 });

    if (await isLastTopAdmin(existing)) {
      return NextResponse.json({ error: 'This is the only top admin account left, so it cannot be deleted' }, { status: 400 });
    }

    await deleteUser(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    // general_tasks.assignee_id is deliberately ON DELETE RESTRICT (a task
    // must always have a real assignee — task history/audit trail is meant
    // to be preserved, not silently orphaned or cascade-deleted) — see
    // db/migrations/20260909120000-create-general-tasks.js. Without this,
    // the admin saw a raw SequelizeForeignKeyConstraintError (OPSQA-DEF-003)
    // instead of being told what to actually do about it.
    if (error instanceof Error && error.name === 'SequelizeForeignKeyConstraintError' && (error as { table?: string }).table === 'general_tasks') {
      return NextResponse.json(
        { error: 'This user cannot be deleted because they still have a task assigned to them. Reassign or complete their task(s) first.' },
        { status: 409 }
      );
    }
    return apiErrorResponse(error);
  }
}
