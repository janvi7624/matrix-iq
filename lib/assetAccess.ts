import { listDepartmentManagers, findHrManagers } from './departmentStore';
import { sqlOrgId } from './tenant/scoping';
import { ALL_ASSETS, findAssetHandlerByUsername, type AssetScope } from './assetStore';
import { handlesAssetDepartment } from './assetShared';
import { ROOM_ASSET_DEPARTMENT } from './assetRooms';

// Who may use HR → Asset Management, and for which asset items.
//
//   Admin / Super Admin      every item; also decide who the handlers are.
//   HR Manager               every item — whoever Department Master lists as
//                            manager of the HR department (/^hr\b/i, the same
//                            definition Reimbursement and Appreciation use).
//   Asset handler            only the asset departments an admin gave them
//                            (e.g. IT, or Admin): they add entries — issue
//                            those items to any employee — and see, edit and
//                            replace just the entries they added themselves.
//                            No report, no Asset Master, no delete. One who
//                            handles Admin items also manages the office
//                            rooms and everything in them.
//   Anyone else              no access — not even the generic 'manager' role
//                            or the 'hr' role on its own: an admin adds them
//                            as a handler. Deliberately NOT viewer.isPrivileged,
//                            which is true for every manager account.
//
// One function answers it for the menu (listVisibleModules), the page guard
// and every /api/hr/assets route, so what is shown and what is allowed agree.

export const ASSET_MODULE_KEY = 'hr-assets';

export interface AssetAccess {
  /** The asset items this viewer may issue, edit, replace and see. */
  scope: AssetScope;
  /** Admin / Super Admin: manage the handler list, delete records. */
  isAdmin: boolean;
  /** May edit the Asset Master list (admins and the HR manager). */
  canEditMaster: boolean;
  /**
   * Admins and the HR manager: all three tabs (Employee Assets, Assets Report,
   * Assets Master), every record, export. false = a handler: add, edit and
   * replace their own entries only.
   */
  fullAccess: boolean;
  /** May manage the office rooms and what is in them (Office Assets). */
  canManageRooms: boolean;
}

const isAdminRole = (role: string) => role === 'admin' || role === 'superadmin';

export async function resolveAssetAccess(viewer: { role: string; username?: string }): Promise<AssetAccess | null> {
  if (isAdminRole(viewer.role)) return { scope: ALL_ASSETS, isAdmin: true, canEditMaster: true, fullAccess: true, canManageRooms: true };
  if (!viewer.username) return null;

  const hrManagers = findHrManagers(await listDepartmentManagers());
  if (hrManagers.some((m) => m.username === viewer.username)) return { scope: ALL_ASSETS, isAdmin: false, canEditMaster: true, fullAccess: true, canManageRooms: true };

  const handler = await findAssetHandlerByUsername(await sqlOrgId('asset access'), viewer.username);
  if (!handler || !handler.asset_departments.length) return null;
  return {
    scope: { all: false, assetDepartments: handler.asset_departments, createdBy: handler.user_id },
    isAdmin: false,
    canEditMaster: false,
    fullAccess: false,
    canManageRooms: handlesAssetDepartment(handler.asset_departments, ROOM_ASSET_DEPARTMENT)
  };
}

export async function canAccessAssets(viewer: { role: string; username?: string }): Promise<boolean> {
  return (await resolveAssetAccess(viewer)) !== null;
}
