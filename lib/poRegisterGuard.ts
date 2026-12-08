import { isModuleAccessAllowed } from './moduleConfigStore';
import { findUserNameAndDeptByUsername } from './userStore';
import { PO_REGISTER_MODULE_KEY } from './poRegisterShared';
import { isPoRegisterTeam } from './poRegisterAccess';
import type { UserRole } from './types';

// Page + API guard for the PO Register: module must be enabled AND the viewer
// must be on the Back Office team (lib/poRegisterAccess.ts isPoRegisterTeam).
export async function canUsePoRegister(viewer: { role: UserRole; username: string; isPrivileged: boolean }): Promise<boolean> {
  if (!(await isModuleAccessAllowed(PO_REGISTER_MODULE_KEY, { role: viewer.role, isPrivileged: viewer.isPrivileged }))) return false;
  const user = await findUserNameAndDeptByUsername(viewer.username);
  return isPoRegisterTeam({ role: viewer.role, username: viewer.username, department: user?.department });
}
