import { authSpan } from './perfAuth';
import { findRoleByKey } from './roleStore';
import { listDepartmentManagers } from './departmentStore';
import { findUserNameAndDeptByUsername } from './userStore';
import { GlobalCapability, ModulePermissionAction } from './types';

// Legacy fallback if a role key isn't found in the store at all (shouldn't
// happen once roleStore's seed has run, but keeps behavior identical to the
// original hardcoded proxy.ts/viewerContext.ts checks if it ever does).
function legacyIsPrivileged(role: string): boolean {
  return role === 'admin' || role === 'superadmin' || role === 'manager';
}

// The one chokepoint every "sees org-wide data vs only their own records"
// decision across the app already flows through (lib/viewerContext.ts) and
// the /admin/* route-area gate (proxy.ts) — generalizing this single
// function is what makes a brand-new admin-created role's isPrivileged flag
// take effect everywhere, without touching any of the ~35 route files that
// merely consume the resulting boolean.
export function resolveIsPrivileged(...args: Parameters<typeof resolveIsPrivilegedUntimed>): ReturnType<typeof resolveIsPrivilegedUntimed> {
  return authSpan(() => resolveIsPrivilegedUntimed(...args));
}
async function resolveIsPrivilegedUntimed(role: string): Promise<boolean> {
  const record = await findRoleByKey(role);
  if (record) return record.status === 'active' && record.isPrivileged;
  return legacyIsPrivileged(role);
}

// Superadmin accounts are invisible to every other role, including "admin"
// (the second-highest tier) — a deliberate restriction, not a department/
// visibility-scope concern: an org's ultimate account holders shouldn't be
// enumerable from an ordinary admin session at all (Employee Directory,
// "View Profile", assignment/handover dropdowns, etc.), not just protected
// from editing (which app/api/admin/users/[id]'s PATCH already enforced).
// Only a superadmin viewer can see other superadmin accounts.
// Who may read the Audit Log. Defined here, and imported by BOTH the page
// (app/admin/audit-log/page.tsx) and its API
// (app/api/admin/audit-log/route.ts), because those two files previously
// hard-coded 'superadmin' each on their own while the module's
// visibleToRoles was editable in Module Manager. The three drifted apart:
// the tile advertised the page to admins and the page then bounced them to
// the dashboard with no explanation. One list, two consumers.
//
// Wider than most /admin pages on purpose — proxy.ts's blanket gate only
// requires isPrivileged, which 'manager' also satisfies, and the audit
// trail is not for every manager in the company.
export const AUDIT_LOG_ROLES = ['superadmin', 'admin'];

export function canViewAuditLog(role: string): boolean {
  return AUDIT_LOG_ROLES.includes(role);
}

export function canViewRole(viewerRole: string, targetRole: string): boolean {
  return targetRole !== 'superadmin' || viewerRole === 'superadmin';
}

export async function hasCapability(role: string, capability: GlobalCapability): Promise<boolean> {
  const record = await findRoleByKey(role);
  if (!record || record.status !== 'active') return false;
  return !!record.permissions[capability];
}

// Additive, safe-by-default module action check for the newer (Section 19/20)
// data-driven modules: an explicit true/false in a role's matrix wins;
// with no override configured, it falls back to the same isPrivileged tier
// that already gated the action before Role Management existed — so nothing
// changes for the 6 built-in roles until an admin edits the matrix.
export async function isModuleActionAllowed(viewer: { role: string; isPrivileged: boolean }, moduleKey: string, action: ModulePermissionAction): Promise<boolean> {
  const record = await findRoleByKey(viewer.role);
  const entry = record?.status === 'active' ? record.permissions.modules[moduleKey] : undefined;
  if (entry && typeof entry[action] === 'boolean') return entry[action] as boolean;
  return viewer.isPrivileged;
}

/**
 * May this viewer change the numbers that set profit margin — Markup %,
 * discounts, custom-product prices, the AMC percentage?
 *
 * This used to be raw `isPrivileged`, which bundled the question with
 * admin-panel access, manageUsers and manageRoles (see the 'manager' role's
 * permissions). The only way to let a Sales manager apply a discount was to
 * also hand them the ability to create accounts and edit roles, so in
 * practice three people whose designation says Manager — National Business
 * Development Manager, Manager - Inside Sales, Robotics Sales Manager — could
 * not discount a quotation at all.
 *
 * Routed through the module matrix instead, so Role Management can grant
 * pricing on its own. isModuleActionAllowed's documented fallback when a role
 * has NO explicit quotation.manage override is viewer.isPrivileged, which is
 * exactly the old behaviour — so every role that existed before this change
 * keeps precisely the rights it had, and nothing moves until someone sets the
 * switch deliberately.
 *
 * Used by the page that renders the locked inputs AND by the write routes
 * that accept the numbers, because before this the lock was cosmetic: the
 * create and revise endpoints spread the request body straight into the
 * store, so anyone who could save a quotation at all could set a discount.
 */
export async function canEditQuotationPricing(viewer: { role: string; isPrivileged: boolean }): Promise<boolean> {
  return isModuleActionAllowed(viewer, 'quotation', 'manage');
}

// Who is authorized to review/approve/assign Marketing Requests — resolved
// from the real org structure (Department = "Marketing", Role = Manager,
// via Department.managerIds) rather than a single hardcoded user id or a
// flat role permission, same precedent as demo-schedule's manager-approval
// route. Falls back to the old flat isModuleActionAllowed('approve') check
// when no department literally named "Marketing" exists yet or it has no
// manager mapped, so nothing gets stuck on an unmapped org.
// Who may route captured leads to sales reps. Mirrors isMarketingManager
// below: an org-wide viewer always can, otherwise it's the people actually
// listed in Department.managerIds for a sales-side department, with the
// module-level 'assign' permission as the escape hatch for orgs whose
// structure doesn't match those department names.
//
// Both Sales departments are checked because the seed ships "Sales" and
// "GEM - Sales" as separate departments feeding the same pipeline (see the
// scorer registry in lib/departmentScoring.ts, which maps both to
// scoreSalesTeam) — a manager of either routes leads.
const LEAD_MANAGER_DEPARTMENTS = ['Sales', 'GEM - Sales'];

// A manager of either Sales department, identified by username alone.
// Lead visibility (lib/leadStore.ts) needs this same test but has no role or
// isPrivileged context to pass, and keeping one definition is what stops
// "can route a lead" and "can see the lead to route" from drifting apart.
export async function isSalesLeadManager(viewerUsername: string): Promise<boolean> {
  const managersByDepartment = await listDepartmentManagers();
  return LEAD_MANAGER_DEPARTMENTS.some((name) =>
    (managersByDepartment[name] || []).some((m) => m.username === viewerUsername)
  );
}

export async function canAssignLeads(viewer: { username: string; role: string; isPrivileged: boolean }): Promise<boolean> {
  if (await hasCapability(viewer.role, 'viewAllDepartments')) return true;
  if (await isSalesLeadManager(viewer.username)) return true;
  if (viewer.isPrivileged) return true;
  return isModuleActionAllowed(viewer, 'leads', 'assign');
}

// Marketing's department name, matched as a leading word rather than by
// exact equality — same reasoning as findHrManagers in lib/departmentStore.ts,
// where "HR" had already been renamed to "HR & Admin" and an exact lookup
// silently matched nothing.
const MARKETING_DEPARTMENT_RE = /^marketing\b/i;

/**
 * Who may curate the shared Materials library — add, rename, re-describe and
 * remove datasheets, case studies and the folders they live in.
 *
 * Deliberately WIDER than isMarketingManager, and deliberately separate from
 * it. Materials was gated on that function, which resolves to whoever is
 * listed in Department Master as a manager of the Marketing department — so
 * an ordinary Marketing team member could not upload a brochure, while the
 * API told them "Only the Marketing team can add materials." The message and
 * the behaviour disagreed, and the only way to grant the upload was to make
 * someone a department manager, which ALSO hands them approval authority
 * over every Marketing Request, their timelines, their assignment and their
 * status. Publishing collateral is ordinary team work; approving other
 * departments' requests is not, and the two should not be the same grant.
 *
 * So: anyone in the Marketing department, plus everyone isMarketingManager
 * already allowed (its manager, org-wide viewers, and its configured
 * fallbacks). The Marketing Request approval chain is untouched and still
 * runs on isMarketingManager.
 */
export async function canManageMaterials(viewer: { username: string; role: string; isPrivileged: boolean }): Promise<boolean> {
  if (await isMarketingManager(viewer)) return true;
  // ViewerContext carries no department, so this is the one extra lookup —
  // paid only when the cheaper manager check has already said no.
  const user = await findUserNameAndDeptByUsername(viewer.username);
  return !!user && MARKETING_DEPARTMENT_RE.test((user.department || '').trim());
}

/**
 * Is this viewer an ordinary member of the Marketing department (not
 * necessarily its manager)? Lets a regular marketing team member — e.g.
 * Divya or Shivam — self-claim an unassigned Marketing Request and hand it
 * off to a teammate, without granting the approval/assignment authority
 * isMarketingManager carries. Deliberately the same department-only check
 * as canManageMaterials, kept separate because the two grants must not
 * silently merge.
 */
export async function isMarketingTeamMember(viewer: { username: string }): Promise<boolean> {
  const user = await findUserNameAndDeptByUsername(viewer.username);
  return !!user && MARKETING_DEPARTMENT_RE.test((user.department || '').trim());
}

export async function isMarketingManager(viewer: { username: string; role: string; isPrivileged: boolean }): Promise<boolean> {
  if (await hasCapability(viewer.role, 'viewAllDepartments')) return true;
  const managers = (await listDepartmentManagers())['Marketing'];
  if (managers && managers.length) return managers.some((m) => m.username === viewer.username);
  if (viewer.isPrivileged) return true;
  return isModuleActionAllowed(viewer, 'marketing-requests', 'approve');
}
