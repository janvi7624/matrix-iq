import { isHrDepartmentName } from './departmentStore';
import type { DepartmentRecord } from './types';

// What a manager may not do on Department Master.
//
// Rights follow a department's name: whoever manages "Accounts" is the Accounts
// manager, and the FIRST active department whose name starts with HR is the HR
// department (findHrManagers). So its name, whether it is active, who manages
// it, and for HR the order, all decide who has those rights. Below admin they
// can't be changed. An unchanged value is fine: the screen may send it along.

type Refusal = { status: 403; error: string } | null;

export const isAdmin = (role: string) => role === 'superadmin' || role === 'admin';
const refuse = (what: string): Refusal => ({ status: 403, error: `Only an Admin or Super Admin can ${what}` });

/** PATCH /api/admin/departments/[id]. Call before anything is saved. */
export function departmentEditRefusal(
  viewer: { role: string },
  existing: Pick<DepartmentRecord, 'name' | 'status' | 'managerIds'>,
  patch: { name?: string; status?: string; managerIds?: string[] }
): Refusal {
  if (isAdmin(viewer.role)) return null;
  if (patch.name !== undefined && patch.name !== existing.name) return refuse('rename a department');
  if (patch.status !== undefined && patch.status !== existing.status) return refuse('switch a department on or off');
  if (patch.managerIds) {
    const next = new Set(patch.managerIds);
    const current = new Set(existing.managerIds);
    if (next.size !== current.size || [...next].some((m) => !current.has(m))) return refuse('change who manages a department');
  }
  return null;
}

/** POST /api/admin/departments/reorder: the order among HR-named departments stays. */
export function departmentReorderRefusal(viewer: { role: string }, departments: Pick<DepartmentRecord, 'id' | 'name' | 'order'>[], orderedIds: string[]): Refusal {
  if (isAdmin(viewer.role)) return null;
  // As reorderDepartments saves it: a department left out keeps its number.
  const position = (d: { id: string; order: number }) => (orderedIds.includes(d.id) ? orderedIds.lastIndexOf(d.id) + 1 : d.order);
  const hr = departments.filter((d) => isHrDepartmentName(d.name)).sort((a, b) => a.order - b.order);
  const kept = hr.every((d, i) => i === 0 || position(hr[i - 1]) < position(d));
  return kept ? null : refuse('change the order of the HR departments');
}
