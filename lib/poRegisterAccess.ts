import { UserRole } from './types';
import { listDepartmentManagers } from './departmentStore';

// Who may DELETE a PO Register entry: admins, and the Back Office
// department's own manager(s) as set in Department Master (the same lookup
// lib/backOfficeAccess.ts uses). Everyone else with the module can add, view,
// edit and download, but not delete — not even the person who added the PO.
export async function canDeletePoRegister(viewer: { role: UserRole; username: string }): Promise<boolean> {
  if (viewer.role === 'admin' || viewer.role === 'superadmin') return true;
  const backOfficeManagers = (await listDepartmentManagers())['Back Office'] || [];
  return backOfficeManagers.some((m) => m.username === viewer.username);
}
