import { db } from './db';
import { canViewRole } from './permissions';
import { isPartnerRoleKey } from './partnerRoles';
import { listRoles } from './roleStore';
import type { UserRecord } from './types';

// Who may be changed through PATCH /api/tms/users/[id].
//
// That route is open to Technical Managers, who are not admins, and it reaches
// everyone in a technical department, including any admin or manager who
// happens to sit there. Admin and superadmin keep what they had. Everyone
// below admin:
//
//  - may change nothing on a superadmin, admin, manager, any role with admin
//    access (isPrivileged) or a partner account, and cannot hand out such a role;
//  - may not change the password, role, email or status of their own account or
//    of any Technical Manager.

const RESTRICTED = new Set(['superadmin', 'admin', 'manager']);

export interface TmsUserPatch {
  email?: unknown;
  role?: unknown;
  password?: unknown;
  status?: unknown;
}

function changesSignIn(existing: Pick<UserRecord, 'email' | 'role' | 'status'>, patch: TmsUserPatch): boolean {
  return (
    (typeof patch.password === 'string' && !!patch.password) ||
    (patch.role !== undefined && patch.role !== existing.role) ||
    (typeof patch.email === 'string' && patch.email.trim() !== existing.email) ||
    ((patch.status === 'active' || patch.status === 'inactive') && patch.status !== existing.status)
  );
}

/** Roles nobody below admin may hand out: see protectionOf. An unknown role counts. */
export async function protectedRoles(): Promise<(key: string) => boolean> {
  const roles = await listRoles();
  return (key) => RESTRICTED.has(key) || isPartnerRoleKey(key) || (roles.find((r) => r.key === key)?.isPrivileged ?? true);
}

/**
 * What counts as protected below admin: a superadmin, admin, manager, any role
 * with admin access, an unknown role, or a partner role or account.
 */
export async function protectionOf(existing: Pick<UserRecord, 'id' | 'role'>): Promise<{ account: boolean; role: (key: string) => boolean }> {
  const [role, row] = await Promise.all([
    protectedRoles(),
    db.User.findOne({ where: { id: existing.id } as never, attributes: ['partnerId'] })
  ]);
  return { account: !row || !!row.get('partnerId') || role(existing.role), role };
}

/** POST /api/tms/users: a TMS role can be given admin access too. */
export async function tmsUserCreateRefusal(viewer: { role: string }, role: string): Promise<{ status: 403; error: string } | null> {
  if (viewer.role === 'superadmin' || viewer.role === 'admin' || !(await protectedRoles())(role)) return null;
  return { status: 403, error: 'Only an Admin can give this role' };
}

/** Why this change is refused, or null. Changes nothing. */
export async function tmsUserEditRefusal(
  viewer: { userId: string; role: string },
  existing: Pick<UserRecord, 'id' | 'email' | 'role' | 'status'>,
  patch: TmsUserPatch
): Promise<{ status: 403 | 404; error: string } | null> {
  // Superadmin accounts are invisible to everyone else, as in /api/admin/users/[id].
  if (!canViewRole(viewer.role, existing.role)) return { status: 404, error: 'User not found' };
  if (viewer.role === 'superadmin' || viewer.role === 'admin') return null;

  const isProtected = await protectionOf(existing);
  if (isProtected.account) {
    return { status: 403, error: 'Only an Admin can change this account' };
  }
  if (typeof patch.role === 'string' && patch.role !== existing.role && isProtected.role(patch.role)) {
    return { status: 403, error: 'Only an Admin can give this role' };
  }
  if ((existing.id === viewer.userId || existing.role === 'technical-manager') && changesSignIn(existing, patch)) {
    return { status: 403, error: 'Only an Admin can change the password, role, email or status of a Technical Manager or of your own account' };
  }
  return null;
}
