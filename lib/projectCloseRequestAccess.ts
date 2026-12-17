import { listDepartmentManagers } from './departmentStore';
import { approversFor } from './reportingManagers';
import { findAdminUsers, findUserById } from './userStore';
import type { ProjectCloseRequestRecord } from './projectCloseRequestStore';
import type { UserRecord } from './types';

// Who decides a Close Project → "Other" request: the requester's reporting
// manager and department manager(s) (the same additive rule as every other
// approval — lib/reportingManagers.ts approversFor), or an admin. Never the
// requester themselves. No manager configured -> admins, so a request can
// never get stuck.

const ADMIN_ROLES = ['admin', 'superadmin'];

/** Usernames to notify for a new request from this person. */
export async function closeRequestApprovers(requester: Pick<UserRecord, 'id' | 'department'>): Promise<string[]> {
  const managers = requester.department
    ? await approversFor({ employeeId: requester.id, departmentName: requester.department, allManagers: await listDepartmentManagers() })
    : [];
  const list = managers.length ? managers : await findAdminUsers();
  return Array.from(new Set(list.map((m) => m.username)));
}

export async function canDecideCloseRequest(viewer: { userId: string; username: string; role: string }, req: ProjectCloseRequestRecord): Promise<boolean> {
  if (req.status !== 'pending') return false;
  if (req.requested_by && req.requested_by === viewer.userId) return false;
  if (ADMIN_ROLES.includes(viewer.role)) return true;
  const requester = req.requested_by ? await findUserById(req.requested_by) : null;
  if (!requester) return false;
  return (await closeRequestApprovers(requester)).includes(viewer.username);
}
