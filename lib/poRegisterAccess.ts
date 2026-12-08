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

// Who may SEE the PO Register at all: the Back Office team only — role
// 'backoffice', anyone in the Back Office department, the Back Office
// department's manager(s), and admins. Used by the menu (listVisibleModules),
// the page and every /api/po-register route, so hiding and blocking agree.
export async function isPoRegisterTeam(viewer: { role: UserRole; username?: string; department?: string | null }): Promise<boolean> {
  if (viewer.role === 'backoffice' || viewer.role === 'admin' || viewer.role === 'superadmin') return true;
  if ((viewer.department || '').trim().toLowerCase() === 'back office') return true;
  if (!viewer.username) return false;
  const backOfficeManagers = (await listDepartmentManagers())['Back Office'] || [];
  return backOfficeManagers.some((m) => m.username === viewer.username);
}
