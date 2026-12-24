import { db } from '../db';
import { runAsOrg } from '../tenant/context';
import { touchSessionEpoch, updateUser } from '../userStore';
import { generateTempPassword } from '../passwords';
import { recordUserInDirectory } from '../userDirectory';
import { OrganizationInputError } from './createOrganization';
import { applyOrgPrefix, currentOrgSlugForUsernames, orgUsernamePrefix } from '../tenant/orgUsername';

// Platform → Organizations → <org> → "Admin sign-in": an organization's
// Admin / Super Admin accounts, with their sign-in IDs, and a way for the
// platform team to change an admin's username or set a new password (e.g. the
// first admin lost the temporary one).
//
// Passwords are stored only as one-way hashes, so an existing password can
// never be shown. A new one is shown once, to whoever set it, and emailed to
// the admin (updateUser, passwordChangeInitiatedBy: 'admin').

const ADMIN_ROLE_KEYS = ['superadmin', 'admin'];
const USERNAME_RE = /^[A-Za-z0-9._-]{3,60}$/;
export const MIN_ADMIN_PASSWORD_LENGTH = 8;

export interface OrgAdminAccount {
  id: string;
  username: string;
  name: string;
  email: string;
  role: string;
  roleLabel: string;
  status: string;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
}

export async function listOrgAdmins(orgId: string): Promise<OrgAdminAccount[]> {
  return runAsOrg(orgId, async () => {
    const rows = await db.User.findAll({
      include: [{ model: db.Role, as: 'role', where: { key: ADMIN_ROLE_KEYS } as never, attributes: ['key', 'label'] }],
      where: { partnerId: null } as never,
      attributes: ['id', 'username', 'name', 'email', 'status', 'mustChangePassword', 'lastLoginAt', 'createdAt'],
      order: [['createdAt', 'ASC']]
    });
    return rows.map((r) => {
      const role = r.get('role') as { get(k: string): unknown } | null;
      const last = r.get('lastLoginAt') as Date | null;
      return {
        id: r.get('id') as string,
        username: r.get('username') as string,
        name: (r.get('name') as string) || '',
        email: (r.get('email') as string) || '',
        role: (role?.get('key') as string) || '',
        roleLabel: (role?.get('label') as string) || '',
        status: r.get('status') as string,
        mustChangePassword: Boolean(r.get('mustChangePassword')),
        lastLoginAt: last ? new Date(last).toISOString() : null
      };
    });
  });
}

export interface OrgAdminChange {
  username?: string;
  /** A new password; '' or undefined leaves it. Use generate for a random one. */
  password?: string;
  generate?: boolean;
  /** Ask the admin to choose their own password at next sign-in. */
  mustChangePassword?: boolean;
}

/**
 * Changes one admin account of one organization. Returns the new password
 * when one was set (to show once), and what changed (for the audit log —
 * never the password itself).
 */
export async function updateOrgAdmin(
  orgId: string,
  userId: string,
  change: OrgAdminChange
): Promise<{ admin: OrgAdminAccount; newPassword: string | null; changed: string[] }> {
  return runAsOrg(orgId, async () => {
    const admins = await listOrgAdmins(orgId);
    const current = admins.find((a) => a.id === userId);
    if (!current) throw new OrganizationInputError('That admin account was not found in this organization.');

    const changed: string[] = [];
    // Outside NANTA a username always starts with "<short name>." — that is
    // how sign-in finds the organization (lib/tenant/orgUsername.ts).
    const slug = await currentOrgSlugForUsernames();
    const username = change.username === undefined ? undefined : applyOrgPrefix(change.username, slug);
    if (username !== undefined && username !== current.username) {
      const own = slug ? username.slice(orgUsernamePrefix(slug).length) : username;
      if (!USERNAME_RE.test(own)) throw new OrganizationInputError('Username: 3–60 letters, digits, dot, underscore or hyphen.');
      // Scoped to this organization by the tenant hooks: two organizations may
      // each have an "admin".
      const taken = await db.User.findOne({
        where: db.Sequelize.where(db.Sequelize.fn('lower', db.Sequelize.col('username')), username.toLowerCase()) as never,
        attributes: ['id']
      });
      if (taken && taken.get('id') !== userId) throw new OrganizationInputError(`The username "${username}" is already used in this organization.`);
      await db.User.update({ username } as never, { where: { id: userId } as never });
      await recordUserInDirectory(userId, orgId, username); // NANTA's user directory follows the rename
      changed.push('username');
    }

    let newPassword: string | null = null;
    if (change.generate) newPassword = generateTempPassword();
    else if (change.password) {
      if (change.password.length < MIN_ADMIN_PASSWORD_LENGTH) throw new OrganizationInputError(`Password must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters.`);
      newPassword = change.password;
    }

    if (newPassword || change.mustChangePassword !== undefined) {
      await updateUser(userId, {
        ...(newPassword ? { password: newPassword, passwordChangeInitiatedBy: 'admin' as const } : {}),
        ...(change.mustChangePassword !== undefined ? { mustChangePassword: change.mustChangePassword } : {})
      });
      if (newPassword) {
        // Signs the account out everywhere: whoever had the old password is out.
        await touchSessionEpoch(userId);
        changed.push('password');
      }
      if (change.mustChangePassword !== undefined && change.mustChangePassword !== current.mustChangePassword) changed.push('mustChangePassword');
    }

    const admin = (await listOrgAdmins(orgId)).find((a) => a.id === userId) ?? current;
    return { admin, newPassword, changed };
  });
}
