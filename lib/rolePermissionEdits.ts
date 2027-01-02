import type { ModulePermissionAction, RolePermissions } from './types';

/**
 * Role Management → "Select All" / "Clear All". The screen lists only the
 * modules the organization has, but a role can hold permissions for others
 * (bought before, or not bought yet):
 *   - select all grants the listed modules and leaves the others as stored, so
 *     nothing is granted that the admin can't see;
 *   - clear all also clears the stored ones, so nothing stays granted unseen.
 */
export function setAllModulePermissions(
  stored: RolePermissions['modules'],
  listedKeys: string[],
  actions: ModulePermissionAction[],
  value: boolean
): RolePermissions['modules'] {
  const next = { ...stored };
  for (const key of value ? listedKeys : [...Object.keys(stored), ...listedKeys]) {
    next[key] = Object.fromEntries(actions.map((a) => [a, value]));
  }
  return next;
}
