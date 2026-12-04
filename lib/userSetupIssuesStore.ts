import { db } from './db';
import { listActiveDepartments, listDepartmentManagers } from './departmentStore';
import { isPartnerRoleKey } from './partnerRoles';
import { findUserSetupIssues, SetupIssueUserInput, UserSetupIssueRow } from './userSetupIssues';

/**
 * Active internal users whose requests route to nobody — no department and/or
 * no resolvable manager. Classification rules live in lib/userSetupIssues.ts.
 * Three queries total (users, departments, department managers), whatever the
 * size of the directory.
 */
export async function listUserSetupIssues(): Promise<UserSetupIssueRow[]> {
  const [rows, departments, managersByDepartment] = await Promise.all([
    db.User.findAll({
      attributes: ['id', 'username', 'name', 'status', 'partnerId', 'department', 'departmentId', 'reportingManagerId'],
      include: [{ model: db.Role, as: 'role', attributes: ['key'] }]
    }),
    listActiveDepartments(),
    listDepartmentManagers()
  ]);

  const users: SetupIssueUserInput[] = rows.map((r) => {
    const plain = r.get({ plain: true }) as Record<string, unknown>;
    const role = (plain.role as { key?: string } | null)?.key ?? '';
    return {
      id: plain.id as string,
      name: (plain.name as string) ?? '',
      username: plain.username as string,
      role,
      status: (plain.status as string) ?? '',
      partnerId: (plain.partnerId as string | null) ?? null,
      isPartnerRole: isPartnerRoleKey(role),
      departmentId: (plain.departmentId as string | null) ?? null,
      departmentText: (plain.department as string | null) ?? null,
      reportingManagerId: (plain.reportingManagerId as string | null) ?? null
    };
  });

  return findUserSetupIssues({
    users,
    departments: departments.map((d) => ({ id: d.id, name: d.name })),
    managersByDepartment,
    activeUserIds: new Set(users.filter((u) => u.status === 'active').map((u) => u.id))
  });
}
