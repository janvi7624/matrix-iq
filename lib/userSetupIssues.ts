// Pure classification for the Employee Directory's "needs attention" panel —
// NO imports, so it is unit-testable without a database and safe to import
// from client code for the type/label definitions.
//
// Requests (expenses, leave, approvals, daily-report escalations…) route to a
// person's personal reporting manager, or — when that is unset — to their
// department's managers (Department Master). A user with neither silently
// routes nowhere. This module finds those users.
//
// The manager rule here MIRRORS lib/reportingManagers.ts's approversFor():
//   * a personal reporting manager that is set AND active replaces the
//     department managers;
//   * an unset, missing or inactive reporting manager falls back to the
//     department managers, looked up by department name in the
//     listDepartmentManagers() map (active departments, active managers only).
// approversFor itself is async and queries per user, so it can't be run over
// the whole directory in one pass; if its rule changes, change it here too.

export type UserSetupIssue = 'no_department' | 'no_manager';

export const USER_SETUP_ISSUE_LABEL: Record<UserSetupIssue, string> = {
  no_department: 'No department',
  no_manager: 'No reporting manager'
};

export interface SetupIssueUserInput {
  id: string;
  name: string;
  username: string;
  role: string;
  status: string;
  /** Account's partner binding — non-empty means an external partner login. */
  partnerId: string | null;
  /** True when the role key is a partner-portal role (isPartnerRoleKey). */
  isPartnerRole: boolean;
  departmentId: string | null;
  /** Legacy free-text department column. */
  departmentText: string | null;
  reportingManagerId: string | null;
}

export interface SetupIssueDepartment {
  id: string;
  name: string;
}

export interface SetupIssueManagerRef {
  id: string;
}

export interface UserSetupIssueRow {
  id: string;
  name: string;
  username: string;
  role: string;
  department: string;
  issues: UserSetupIssue[];
}

export interface ClassifyInput {
  users: SetupIssueUserInput[];
  /** Active departments (Department Master). */
  departments: SetupIssueDepartment[];
  /** listDepartmentManagers(): department name -> active managers. */
  managersByDepartment: Record<string, SetupIssueManagerRef[]>;
  /** Ids of every active user — to tell a live reporting manager from a stale one. */
  activeUserIds: Set<string>;
}

/**
 * The department this user actually belongs to: the departmentId FK when it
 * points at an active department, otherwise the legacy text matched against
 * an active department's name (trimmed, case-insensitive). Null when neither.
 */
export function resolveUserDepartment(
  user: Pick<SetupIssueUserInput, 'departmentId' | 'departmentText'>,
  departments: SetupIssueDepartment[]
): SetupIssueDepartment | null {
  if (user.departmentId) {
    const byId = departments.find((d) => d.id === user.departmentId);
    if (byId) return byId;
  }
  const text = (user.departmentText || '').trim().toLowerCase();
  if (!text) return null;
  return departments.find((d) => d.name.trim().toLowerCase() === text) ?? null;
}

/**
 * Ids of the people this user's requests route to — same rule as
 * approversFor() (see header).
 */
export function effectiveApproverIds(
  user: Pick<SetupIssueUserInput, 'reportingManagerId'>,
  departmentName: string | null,
  managersByDepartment: Record<string, SetupIssueManagerRef[]>,
  activeUserIds: Set<string>
): string[] {
  if (user.reportingManagerId && activeUserIds.has(user.reportingManagerId)) return [user.reportingManagerId];
  const managers = departmentName ? managersByDepartment[departmentName] || [] : [];
  return managers.map((m) => m.id);
}

/** Active internal staff only: not inactive, not a partner account. */
export function isActiveInternalUser(user: Pick<SetupIssueUserInput, 'status' | 'partnerId' | 'isPartnerRole'>): boolean {
  return user.status === 'active' && !user.partnerId && !user.isPartnerRole;
}

export function classifyUser(user: SetupIssueUserInput, input: Omit<ClassifyInput, 'users'>): UserSetupIssue[] {
  const issues: UserSetupIssue[] = [];
  const department = resolveUserDepartment(user, input.departments);
  if (!department) issues.push('no_department');
  // Look managers up by the canonical name when resolved, else the raw text —
  // the raw text is what approversFor's callers would pass.
  const departmentName = department?.name ?? ((user.departmentText || '').trim() || null);
  const approvers = effectiveApproverIds(user, departmentName, input.managersByDepartment, input.activeUserIds);
  // Being your own only approver is the same as having none.
  if (!approvers.some((id) => id !== user.id)) issues.push('no_manager');
  return issues;
}

/** Active internal users with at least one issue, sorted by name. */
export function findUserSetupIssues(input: ClassifyInput): UserSetupIssueRow[] {
  const rows: UserSetupIssueRow[] = [];
  for (const user of input.users) {
    if (!isActiveInternalUser(user)) continue;
    const issues = classifyUser(user, input);
    if (!issues.length) continue;
    const department = resolveUserDepartment(user, input.departments);
    rows.push({
      id: user.id,
      name: user.name || user.username,
      username: user.username,
      role: user.role,
      department: department?.name ?? (user.departmentText || '').trim(),
      issues
    });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}
