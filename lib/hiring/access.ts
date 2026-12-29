import { listDepartmentManagers, findHrManagers, departmentsManagedBy } from '../departmentStore';
import { pageRead } from '../pageRead';
import { sqlOrgId } from '../tenant/scoping';
import { select } from './db';

// Who may use HR → Hiring, and what they may see and do.
//
//   admin       Admin / Super Admin. Everything, including Hiring Settings
//               and which AI providers may receive candidate resumes.
//   hr          The 'hr' role and the HR department's manager(s) (the same
//               /^hr\b/i definition Reimbursement and Appreciation use).
//               Jobs, connectors, every candidate, every decision and email.
//   manager     A department manager (Department Master), or a 'manager'-role
//               account. Read-only on jobs; sees candidates only for jobs of
//               the departments they manage or where they are the hiring
//               manager, plus any interview they are on. May add notes and
//               interview feedback. No decisions, no candidate emails.
//   interviewer Anyone else assigned to an interview: only those candidates;
//               may submit their own feedback and add notes.
//   (none)      No access — no tile, page or API.
//
// Deliberately NOT viewer.isPrivileged on its own for the hr tier: that flag
// is true for every manager account, and candidate data is HR's.
//
// One function answers it for the menu (lib/moduleConfigStore.ts), every page
// guard and every /api/hr/hiring route, so what is shown and what is allowed
// cannot disagree.

export const HIRING_MODULE_KEY = 'hr-hiring';

export type HiringLevel = 'admin' | 'hr' | 'manager' | 'interviewer';

export interface HiringAccess {
  level: HiringLevel;
  userId: string;
  /** Full candidate visibility (admin/hr). */
  seesAll: boolean;
  /** Departments this viewer manages (manager tier scoping). */
  departmentIds: string[];
  canManageJobs: boolean;
  canManageConnectors: boolean;
  /** Stage decisions, AI override, interview scheduling, candidate emails. */
  canDecide: boolean;
  /** Thresholds, weights, careers page, switches. */
  canConfigure: boolean;
  /** Which AI providers may receive candidate data. */
  canApproveAiProviders: boolean;
}

interface ViewerLike {
  userId?: string;
  id?: string;
  username?: string;
  role: string;
  isPrivileged?: boolean;
}

const isAdminRole = (role: string) => role === 'admin' || role === 'superadmin';

function full(level: 'admin' | 'hr', userId: string): HiringAccess {
  return {
    level,
    userId,
    seesAll: true,
    departmentIds: [],
    canManageJobs: true,
    canManageConnectors: true,
    canDecide: true,
    canConfigure: true,
    canApproveAiProviders: level === 'admin'
  };
}

function limited(level: 'manager' | 'interviewer', userId: string, departmentIds: string[]): HiringAccess {
  return {
    level,
    userId,
    seesAll: false,
    departmentIds,
    canManageJobs: false,
    canManageConnectors: false,
    canDecide: false,
    canConfigure: false,
    canApproveAiProviders: false
  };
}

async function isInterviewer(userId: string): Promise<boolean> {
  const org = await sqlOrgId('hiring access interviewer');
  try {
    const rows = await select<{ one: number }>(
      'SELECT 1 AS one FROM hiring_interviewers WHERE organization_id = :org AND user_id = :userId LIMIT 1',
      { org, userId }
    );
    return rows.length > 0;
  } catch {
    // Tables not created yet: no interviewer grants exist.
    return false;
  }
}

async function userIdFor(username: string): Promise<string> {
  const org = await sqlOrgId('hiring access user');
  const rows = await select<{ id: string }>(
    `SELECT id FROM users WHERE organization_id = :org AND lower(username) = lower(:username) AND "deletedAt" IS NULL LIMIT 1`,
    { org, username }
  );
  return rows[0]?.id ?? '';
}

export async function resolveHiringAccess(viewer: ViewerLike): Promise<HiringAccess | null> {
  // The module list (lib/moduleConfigStore.ts) knows the username, not the id.
  const userId = viewer.userId || viewer.id || (viewer.username ? await pageRead('hiring-user-id', viewer.username, () => userIdFor(viewer.username as string)) : '');
  if (!userId) return null;
  if (isAdminRole(viewer.role)) return full('admin', userId);
  if (viewer.role === 'hr') return full('hr', userId);
  if (!viewer.username) return null;

  const hrManagers = findHrManagers(await listDepartmentManagers());
  if (hrManagers.some((m) => m.username === viewer.username)) return full('hr', userId);

  const managed = await departmentsManagedBy(viewer.username);
  if (managed.length || viewer.role === 'manager') return limited('manager', userId, managed.map((d) => d.id));

  if (await isInterviewer(userId)) return limited('interviewer', userId, []);
  return null;
}

export async function canAccessHiring(viewer: ViewerLike): Promise<boolean> {
  return (await resolveHiringAccess(viewer)) !== null;
}

/**
 * SQL fragment restricting hiring_applications `a` (joined to hiring_jobs `j`)
 * to what this viewer may see. Empty for full access. Uses :scopeUser and
 * :scopeDepts, which scopeReplacements() supplies.
 */
export function applicationScopeSql(access: HiringAccess): string {
  if (access.seesAll) return '';
  const interviewerClause = `EXISTS (SELECT 1 FROM hiring_interviews siv JOIN hiring_interviewers sih ON sih.interview_id = siv.id AND sih.organization_id = siv.organization_id
            WHERE siv.organization_id = a.organization_id AND siv.application_id = a.id AND sih.user_id = :scopeUser)`;
  if (access.level === 'interviewer') return `AND ${interviewerClause}`;
  const deptClause = access.departmentIds.length ? 'j.department_id IN (:scopeDepts) OR ' : '';
  return `AND (${deptClause}j.hiring_manager_id = :scopeUser OR ${interviewerClause})`;
}

/** SQL fragment restricting hiring_jobs `j` for the manager tier (interviewers see no job list). */
export function jobScopeSql(access: HiringAccess): string {
  if (access.seesAll) return '';
  if (access.level === 'interviewer') return 'AND false';
  const deptClause = access.departmentIds.length ? 'j.department_id IN (:scopeDepts) OR ' : '';
  return `AND (${deptClause}j.hiring_manager_id = :scopeUser)`;
}

export function scopeReplacements(access: HiringAccess): Record<string, unknown> {
  return { scopeUser: access.userId, scopeDepts: access.departmentIds.length ? access.departmentIds : ['00000000-0000-0000-0000-000000000000'] };
}
