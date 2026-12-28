import { NextRequest, NextResponse } from 'next/server';
import { findUserById, updateUser } from '@/lib/userStore';
import { generateTempPassword } from '@/lib/passwords';
import { apiErrorResponse } from '@/lib/apiError';
import { requireAdminAreaViewer } from '@/lib/adminRouteViewer';
import { canViewRole } from '@/lib/permissions';
import { canActOnRole, resolveUserAdminAuthority } from '@/lib/userAdminScope';

// Base auth + admin/superadmin gating happens in proxy.ts (matcher:
// /api/admin/:path*). There's no way to recover a user's original temp
// password (only its hash is stored), so "resend" is really "issue a new
// one and email it" — the same admin-reset path PATCH .../[id] already
// uses (updateUser + passwordChangeInitiatedBy: 'admin'), just with the
// password generated here instead of typed by the admin.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireAdminAreaViewer(request);
  if (viewer instanceof NextResponse) return viewer;

  const { id } = await params;
  try {
    const existing = await findUserById(id);
    // Same rules as PATCH /api/admin/users/[id]: this resets a password and
    // returns it, so it must reach nobody that route would refuse. All of it
    // runs before a password is generated.
    if (!existing || !canViewRole(viewer.role, existing.role)) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }
    const authority = await resolveUserAdminAuthority(viewer);
    if (!authority.seesOrgWide && !authority.scopedUserIds!.includes(id)) {
      return NextResponse.json({ error: 'Forbidden — outside your department' }, { status: 403 });
    }
    if (!authority.adminTier) {
      if (existing.id === viewer.userId) {
        return NextResponse.json({ error: 'Ask an Admin to reset your own account' }, { status: 403 });
      }
      if (!canActOnRole(authority, existing.role)) {
        return NextResponse.json({ error: 'Only an Admin can reset an Admin or Manager account' }, { status: 403 });
      }
    }
    if (!existing.email) {
      return NextResponse.json({ error: 'This user has no email address on file — add one first' }, { status: 400 });
    }

    const tempPassword = generateTempPassword();
    // Awaited (not fire-and-forget) — this is an explicit single-shot admin
    // action, so a 200 here should mean the send actually completed, not
    // just that the DB write did.
    const updated = await updateUser(id, { password: tempPassword, passwordChangeInitiatedBy: 'admin', mustChangePassword: true, awaitNotifications: true });
    if (!updated) return NextResponse.json({ error: 'User not found' }, { status: 404 });

    // Returned so a caller that's already showing this user's credentials on
    // screen (e.g. the Excel import results table) can keep that display in
    // sync with the password that was actually just emailed — the admin
    // triggering this is already privileged to know it, same as the import
    // commit response that shows it the first time.
    return NextResponse.json({ ok: true, email: updated.email, tempPassword });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
