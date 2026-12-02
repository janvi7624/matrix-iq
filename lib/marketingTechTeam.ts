import { db } from '@/lib/db';
import { listDepartmentManagers } from '@/lib/departmentStore';

export interface TeamMember {
  id: string;
  username: string;
  name: string;
  department: string;
}

/**
 * Active people in the department(s) this user manages, excluding the user
 * themselves. Empty when they manage no department.
 *
 * Used so a department manager who was assigned (or auto-assigned) as a
 * marketing request's technical reviewer can hand the review to someone in
 * their own team — and only their own team.
 */
export async function listManagedTeam(userId: string): Promise<TeamMember[]> {
  if (!userId) return [];
  const byDepartment = await listDepartmentManagers();
  const managed = Object.entries(byDepartment)
    .filter(([, managers]) => managers.some((m) => m.id === userId))
    .map(([name]) => name);
  if (!managed.length) return [];

  const rows = await db.User.findAll({
    where: { department: managed, status: 'active' } as never,
    attributes: ['id', 'username', 'name', 'department']
  });
  return rows
    .map((u) => ({
      id: u.get('id') as string,
      username: u.get('username') as string,
      name: (u.get('name') as string) || (u.get('username') as string),
      department: (u.get('department') as string) || ''
    }))
    .filter((u) => u.id !== userId)
    .sort((a, b) => a.name.localeCompare(b.name));
}
