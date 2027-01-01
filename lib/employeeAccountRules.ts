import { Op } from 'sequelize';
import { db } from './db';
import { isTopRole } from './orgTopRole';
import { configOrgId } from './tenant/configOrg';
import { protectedRoles, protectionOf } from './tmsUserRules';
import type { UserRecord } from './types';

// Who HR and department heads may change from HR Employees and Employee Exit.
// Both are open to people who are not admins. "Protected" is the rule TMS Users
// uses (lib/tmsUserRules.ts). These functions only read.

type Viewer = { userId: string; role: string };
type Refusal = { status: 403; error: string } | null;

const isAdmin = (role: string) => role === 'superadmin' || role === 'admin';

/** POST /api/hr/employees. Call before the account is created. */
export async function hrEmployeeCreateRefusal(viewer: { role: string }, input: { role?: unknown; isDepartmentManager?: unknown }): Promise<Refusal> {
  if (isAdmin(viewer.role)) return null;
  if (typeof input.role === 'string' && input.role && (await protectedRoles())(input.role)) return { status: 403, error: 'Only an Admin can give this role' };
  if (input.isDepartmentManager === true) return { status: 403, error: 'Only an Admin or Super Admin can make someone a department manager' };
  return null;
}

/**
 * PATCH /api/hr/employees/[id]: the email and role. Other fields are fine, except
 * on the organization's top admin. (NANTA's, the Super Admin, HR can't even see.)
 */
export async function hrEmployeeEditRefusal(viewer: Viewer, existing: Pick<UserRecord, 'id' | 'email' | 'role'>, patch: { email?: unknown; role?: unknown }): Promise<Refusal> {
  if (isAdmin(viewer.role)) return null;
  if (isTopRole(existing.role, await configOrgId('employee edit'))) return { status: 403, error: 'Only an Admin can change this account' };
  // The form sends every field, so an unchanged value is not a change.
  const newRole = typeof patch.role === 'string' && patch.role && patch.role !== existing.role ? patch.role : null;
  const newEmail = typeof patch.email === 'string' && patch.email.trim() !== (existing.email ?? '').trim();
  if (!newRole && !newEmail) return null;

  const isProtected = await protectionOf(existing);
  if (isProtected.account) return { status: 403, error: 'Only an Admin can change the email or role of this account' };
  if (newRole && existing.id === viewer.userId) return { status: 403, error: 'You cannot change your own role' };
  if (newRole && isProtected.role(newRole)) return { status: 403, error: 'Only an Admin can give this role' };
  return null;
}

/** Employee Exit, both the commit and the delete. Call before any work is reassigned. */
export async function employeeExitRefusal(viewer: Viewer, existing: Pick<UserRecord, 'id' | 'role'>): Promise<Refusal> {
  if (existing.role === 'superadmin') {
    if (viewer.role !== 'superadmin') return { status: 403, error: 'Only a Super Admin can exit a Super Admin' };
    // Counted by this account's own role row, which belongs to its organisation.
    const row = await db.User.findOne({ where: { id: existing.id } as never, attributes: ['roleId'] });
    const others = row ? await db.User.count({ where: { roleId: row.get('roleId'), status: 'active', id: { [Op.ne]: existing.id } } as never }) : 0;
    return others ? null : { status: 403, error: 'The last active Super Admin cannot be exited' };
  }
  if (isAdmin(viewer.role)) return null;
  if (existing.id === viewer.userId) return { status: 403, error: 'You cannot exit your own account' };
  if ((await protectionOf(existing)).account) return { status: 403, error: 'Only an Admin can exit this account' };
  return null;
}
