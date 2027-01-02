import { randomBytes } from 'node:crypto';
import { sequelize } from '../db';
import { runUnscoped } from '../tenant/context';
import { hashPassword } from '../passwords';
import type { PlatformRole } from './session';

// Platform team management (owners only): add a teammate (with a one-time
// password), change role, deactivate / reactivate, reset password, reset
// two-factor. Guards keep at least one active owner. Server only.

export const PLATFORM_ROLES: PlatformRole[] = ['owner', 'admin', 'support', 'billing'];
export const PLATFORM_ROLE_LABEL: Record<PlatformRole, string> = {
  owner: 'Owner — everything, incl. the team',
  admin: 'Admin — organizations, subscriptions, billing',
  support: 'Support — view organizations, support access',
  billing: 'Billing — invoices and costs'
};

export interface TeamMember {
  id: string;
  email: string;
  name: string;
  platform_role: PlatformRole;
  status: 'active' | 'inactive';
  totp_enabled: boolean;
  last_login_at: string | null;
  created_at: string;
}

async function select<T>(sql: string, replacements: Record<string, unknown> = {}): Promise<T[]> {
  return (await runUnscoped(() => sequelize.query(sql, { replacements, type: 'SELECT' }))) as T[];
}

export function strongPassword(): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#%';
  return Array.from(randomBytes(18), (b) => alphabet[b % alphabet.length]).join('');
}

export class TeamError extends Error {}

export async function listTeam(): Promise<TeamMember[]> {
  return select<TeamMember>('SELECT id, email, name, platform_role, status, totp_enabled, last_login_at, created_at FROM platform_users ORDER BY created_at');
}

export async function addTeamMember(input: { email: string; name: string; role: PlatformRole }): Promise<{ id: string; password: string }> {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new TeamError('Enter a valid email.');
  if (!PLATFORM_ROLES.includes(input.role)) throw new TeamError('Pick a role.');
  const existing = await select('SELECT id FROM platform_users WHERE lower(email) = :email', { email });
  if (existing.length) throw new TeamError('That email is already on the platform team.');
  const password = strongPassword();
  const rows = await select<{ id: string }>(
    'INSERT INTO platform_users (email, name, platform_role, password_hash) VALUES (:email, :name, :role, :hash) RETURNING id',
    { email, name: input.name.trim().slice(0, 255), role: input.role, hash: await hashPassword(password) }
  );
  return { id: rows[0].id, password };
}

/** Pure: would this change leave the team without an active owner? */
export function leavesNoActiveOwner(team: Pick<TeamMember, 'id' | 'platform_role' | 'status'>[], targetId: string, change: { role?: PlatformRole; status?: 'active' | 'inactive' }): boolean {
  const after = team.map((m) => (m.id === targetId ? { ...m, platform_role: change.role ?? m.platform_role, status: change.status ?? m.status } : m));
  return !after.some((m) => m.platform_role === 'owner' && m.status === 'active');
}

// Every change below ends the person's open sessions (sessions_revoked_at,
// docs/enterprise-saas-audit.md §17): a new role, password or two-factor takes
// effect on their next sign-in, and a stolen session dies with the old credential.
export async function updateTeamMember(actorId: string, targetId: string, change: { role?: PlatformRole; status?: 'active' | 'inactive' }): Promise<void> {
  if (change.role && !PLATFORM_ROLES.includes(change.role)) throw new TeamError('Pick a role.');
  if (targetId === actorId && change.status === 'inactive') throw new TeamError("You can't deactivate yourself.");
  const team = await listTeam();
  if (!team.some((m) => m.id === targetId)) throw new TeamError('Not found.');
  if (leavesNoActiveOwner(team, targetId, change)) throw new TeamError('The platform must keep at least one active owner.');
  if (change.role) await select('UPDATE platform_users SET platform_role = :role, sessions_revoked_at = NOW(), updated_at = NOW() WHERE id = :id RETURNING id', { id: targetId, role: change.role });
  if (change.status) await select('UPDATE platform_users SET status = :status, sessions_revoked_at = NOW(), updated_at = NOW() WHERE id = :id RETURNING id', { id: targetId, status: change.status });
}

export async function resetTeamPassword(targetId: string): Promise<string> {
  const password = strongPassword();
  await select('UPDATE platform_users SET password_hash = :hash, sessions_revoked_at = NOW(), updated_at = NOW() WHERE id = :id RETURNING id', { id: targetId, hash: await hashPassword(password) });
  return password;
}

export async function resetTeamTwoFactor(targetId: string): Promise<void> {
  await select('UPDATE platform_users SET totp_secret = NULL, totp_enabled = false, totp_last_step = NULL, sessions_revoked_at = NOW(), updated_at = NOW() WHERE id = :id RETURNING id', { id: targetId });
}
