import { createHash } from 'node:crypto';
import { db } from '../../db';
import { isSessionEpochCurrent, type SessionPayload } from '../../auth';
import { findUserStatusById } from '../../userStore';
import { getOrgStatus, orgIsBlocked } from '../../tenant/orgStatus';
import { tenantScopingMode } from '../../tenant/context';
import { NANTA_ORG_ID } from '../../tenant/organizations';
import { departmentsManagedBy } from '../../departmentStore';
import { resolveVisibilityScope } from '../../departmentScope';
import type { ViewerContext } from '../../viewerContext';
import type { TmsViewer } from '../../tmsAccess';

// The ONE identity every chat tool receives (design §1.1, decision 2).
//
// Same refusals as getViewerContext (lib/viewerContext.ts:72-89): inactive or
// missing user, stale session epoch, blocked organisation, token/org
// mismatch, partner account. One deliberate difference: role key,
// isPrivileged and viewAllDepartments come from the user's CURRENT role row
// in the database, never from the token (getViewerContext uses the token role,
// :76,94). Tools must not read the token's role or isPrivileged.

export interface ChatViewer {
  userId: string;
  username: string;
  name: string;
  roleKey: string;
  isPrivileged: boolean;
  viewAllDepartments: boolean;
  departmentId: string;
  departmentName: string;
  orgId: string;
}

export async function buildChatViewer(session: SessionPayload | null): Promise<ChatViewer | null> {
  if (!session) return null;
  const sessionOrg = session.orgId || NANTA_ORG_ID;
  const status = await findUserStatusById(session.sub, sessionOrg);
  if (!status || status.status === 'inactive') return null;
  if (!isSessionEpochCurrent(session, status.sessionEpoch)) return null;
  if (status.organizationId && orgIsBlocked(await getOrgStatus(status.organizationId))) return null;
  if (tenantScopingMode() !== 'off' && status.organizationId && status.organizationId !== sessionOrg) return null;
  if (status.partnerId) return null;

  // Live user row + live role row (uncached).
  const user = await db.User.findOne({
    where: { id: session.sub } as never,
    attributes: ['id', 'username', 'name', 'department', 'departmentId', 'status'],
    include: [{ model: db.Role, as: 'role', attributes: ['key', 'isPrivileged', 'status', 'permissions'] }]
  });
  if (!user) return null;
  const plain = user.get({ plain: true }) as {
    id: string; username: string; name: string; department: string | null; departmentId: string | null; status: string;
    role: { key: string; isPrivileged: boolean; status: string; permissions: Record<string, unknown> | null } | null;
  };
  if (plain.status === 'inactive' || !plain.role) return null;
  const roleActive = plain.role.status === 'active';
  return {
    userId: plain.id,
    username: plain.username,
    name: plain.name || plain.username,
    roleKey: plain.role.key,
    isPrivileged: roleActive && !!plain.role.isPrivileged,
    viewAllDepartments: roleActive && !!plain.role.permissions?.viewAllDepartments,
    departmentId: plain.departmentId || '',
    departmentName: plain.department || '',
    orgId: status.organizationId || sessionOrg
  };
}

/** ViewerContext-shaped view for existing helpers — every field from the DB-built ChatViewer. */
export function asViewerContext(v: ChatViewer): ViewerContext {
  return { userId: v.userId, username: v.username, name: v.name, role: v.roleKey as never, isPrivileged: v.isPrivileged, partnerId: '' } as ViewerContext;
}

export function asTmsViewer(v: ChatViewer): TmsViewer {
  return { ...asViewerContext(v), department: v.departmentName, departmentId: v.departmentId } as TmsViewer;
}

/** Module-gate input with `department` ALWAYS passed, so isModuleAccessAllowed never reads the cookie (moduleConfigStore.ts:879-894). */
export function moduleViewer(v: ChatViewer, isDepartmentManager: boolean) {
  return { role: v.roleKey as never, isPrivileged: v.isPrivileged, department: v.departmentName || null, isDepartmentManager, username: v.username, partnerId: null };
}

/**
 * Role + scope fingerprint: an answer produced under a different one is never
 * replayed to the model. Covers the role, the people whose records the user
 * may see (own, managed departments, direct reports: resolveVisibilityScope)
 * and every module the chat tools depend on.
 */
export async function scopeFingerprint(v: ChatViewer, openModules: string[]): Promise<string> {
  const [managed, scope] = await Promise.all([departmentsManagedBy(v.username), resolveVisibilityScope(v.username)]);
  const people = scope.scopedUserIds ? [...scope.scopedUserIds].sort() : 'all';
  return createHash('sha256')
    .update(JSON.stringify([v.roleKey, v.isPrivileged, v.viewAllDepartments, v.departmentId, managed.map((d) => d.id).sort(), people, [...openModules].sort()]))
    .digest('hex');
}
