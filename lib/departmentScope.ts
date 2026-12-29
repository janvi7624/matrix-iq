import { db } from './db';
import { hasCapability } from './permissions';
import { departmentsManagedBy } from './departmentStore';
import { directReportIdsFor } from './reportingManagers';
import { coalesce } from './inflight';
import { requestMemo } from './requestMemo';
import { getTenantContext } from './tenant/context';
import { requestOrgId } from './tenant/requestOrg';

export interface VisibilityScope {
  // true: no filtering needed, the caller sees every record (Admin/Super
  // Admin by default, or any role explicitly granted the viewAllDepartments
  // capability in Role Management).
  seesOrgWide: boolean;
  // null only when seesOrgWide is true. Otherwise the full set of user ids
  // whose records this viewer may see: their own id, plus — if they manage
  // one or more departments (Department.managerIds) — every active user in
  // those department(s) too, plus anyone who reports to them personally
  // (users.reportingManagerId, see lib/reportingManagers.ts). A viewer who
  // manages no department and has no direct reports gets back exactly
  // [ownId], identical to the app's original own-records-only rule.
  scopedUserIds: string[] | null;
}

const UNKNOWN_USER_ID = '00000000-0000-0000-0000-000000000000';

// The one place every store's list() should resolve "which records can this
// viewer see" from, replacing the old blanket isPrivileged check. Takes only
// a username — no call-site signature changes needed anywhere else in the
// app; each store still receives (viewerUsername, viewerIsPrivileged) as
// before and keeps using viewerIsPrivileged for whatever capability checks
// already lived in that file (e.g. remove()), only the visibility branch
// changes to call this instead.
export async function resolveVisibilityScope(viewerUsername: string): Promise<VisibilityScope> {
  // Runs ~7 times per dashboard load, mostly concurrently: share one in-flight
  // resolution per (organisation, username). Nothing is reused after it
  // settles (lib/inflight.ts), so scope changes apply on the next request.
  const org = getTenantContext()?.orgId || (await requestOrgId());
  if (!org) return loadVisibilityScope(viewerUsername);
  // Within one request the answer is also kept: several stores ask in turn.
  const key = `scope:${org}:${viewerUsername}`;
  const shared = await requestMemo(key, () => coalesce(key, () => loadVisibilityScope(viewerUsername)));
  return { seesOrgWide: shared.seesOrgWide, scopedUserIds: shared.scopedUserIds ? [...shared.scopedUserIds] : null };
}

async function loadVisibilityScope(viewerUsername: string): Promise<VisibilityScope> {
  const user = await db.User.findOne({ where: { username: viewerUsername } as never, include: [{ model: db.Role, as: 'role', attributes: ['key'] }] });
  if (!user) return { seesOrgWide: false, scopedUserIds: [UNKNOWN_USER_ID] };

  const plain = user.get({ plain: true }) as Record<string, unknown>;
  const ownUserId = plain.id as string;
  const roleKey = (plain.role as { key?: string } | null)?.key ?? '';

  if (await hasCapability(roleKey, 'viewAllDepartments')) {
    return { seesOrgWide: true, scopedUserIds: null };
  }

  // Two independent ways to be somebody's manager, unioned: managing their
  // DEPARTMENT, or being named as their personal reporting manager. Someone
  // can have one, both or neither — a person with direct reports but no
  // department to manage is exactly the case this was added for, so the
  // early return below has to consider both before giving up.
  const [managed, directReportIds] = await Promise.all([
    departmentsManagedBy(viewerUsername),
    // directReportIdsFor, not ...ForUsername: we already resolved this
    // viewer's row above, and the username variant would re-query the users
    // table just to turn the name back into the id we are holding. One
    // wasted round trip per call, and this function runs ~7 times per
    // dashboard load (every store resolves its own scope).
    directReportIdsFor(ownUserId)
  ]);
  if (!managed.length && !directReportIds.length) {
    return { seesOrgWide: false, scopedUserIds: [ownUserId] };
  }

  const members = managed.length
    ? await db.User.findAll({ where: { departmentId: managed.map((d) => d.id) } as never, attributes: ['id'] })
    : [];
  const scopedUserIds = Array.from(
    new Set([ownUserId, ...members.map((m) => m.get('id') as string), ...directReportIds])
  );
  return { seesOrgWide: false, scopedUserIds };
}

/**
 * Department-only variant of resolveVisibilityScope, for actions that must
 * stay inside the departments a person MANAGES (Department.managerIds) —
 * Employee Exit and department-head User Management. Personal direct reports
 * in OTHER departments are deliberately not included: those people belong to
 * another department head for these purposes.
 *
 * Also returns the managed department names, so callers can validate a
 * department field (e.g. "create a user in my department").
 */
export interface DepartmentOnlyScope extends VisibilityScope {
  managedDepartmentNames: string[];
}

export async function resolveDepartmentOnlyScope(viewerUsername: string): Promise<DepartmentOnlyScope> {
  const user = await db.User.findOne({ where: { username: viewerUsername } as never, include: [{ model: db.Role, as: 'role', attributes: ['key'] }] });
  if (!user) return { seesOrgWide: false, scopedUserIds: [UNKNOWN_USER_ID], managedDepartmentNames: [] };

  const plain = user.get({ plain: true }) as Record<string, unknown>;
  const ownUserId = plain.id as string;
  const roleKey = (plain.role as { key?: string } | null)?.key ?? '';

  if (await hasCapability(roleKey, 'viewAllDepartments')) {
    return { seesOrgWide: true, scopedUserIds: null, managedDepartmentNames: [] };
  }

  const managed = await departmentsManagedBy(viewerUsername);
  if (!managed.length) return { seesOrgWide: false, scopedUserIds: [ownUserId], managedDepartmentNames: [] };

  const members = await db.User.findAll({ where: { departmentId: managed.map((d) => d.id) } as never, attributes: ['id'] });
  return {
    seesOrgWide: false,
    scopedUserIds: Array.from(new Set([ownUserId, ...members.map((m) => m.get('id') as string)])),
    managedDepartmentNames: managed.map((d) => d.name)
  };
}

// Single-record access check for the simple "record has one created_by
// username" shape (Quotations, Site Visits, Leads, Delivery Challans) —
// mirrors the department-scoped list() rule those stores now use, so a
// department manager can open a team member's record directly by id, but
// nobody can reach another department's record just by knowing its id. Not
// for Projects — those also need the assigned_technical_person_id branch,
// see app/api/projects/[id]/route.ts's own canAccessProject.
export async function canAccessOwnedRecord(viewerUsername: string, recordOwnerUsername: string): Promise<boolean> {
  const scope = await resolveVisibilityScope(viewerUsername);
  if (scope.seesOrgWide) return true;
  if (!recordOwnerUsername) return false;
  const owner = await db.User.findOne({ where: { username: recordOwnerUsername } as never, attributes: ['id'] });
  return owner ? (scope.scopedUserIds ?? []).includes(owner.get('id') as string) : false;
}
