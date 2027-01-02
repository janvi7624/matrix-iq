import { Op } from 'sequelize';
import { db } from './db';
import { listDepartmentManagers } from './departmentStore';
import { approversFor, approversForMany, ManagerRef } from './reportingManagers';
import { findUsersByIds } from './userStore';

// Manager-Controlled Demo Approval Sync.
//
// The demo flow is a SEQUENTIAL chain, not two parallel approvals:
//   pending_technical -> (assigned person accepts) -> pending_manager
//                     -> (manager approves) -> pending_backoffice | ready_for_demo
//
// With sync ON, that chain collapses to a single step: whichever of the two
// acts first carries the demo all the way to the post-manager status, and the
// other side's approval is recorded as auto-approved rather than demanded.
// Rejection is untouched — a reject by either party still cancels, because
// "either may approve" must never become "either may be overruled silently".
//
// WHOSE setting decides (confirmed decision): sync applies only when EVERY
// eligible manager for the assigned person has it on. approversFor() is
// additive — a named reporting manager is returned alongside the department
// managers — so any one of them may act, and letting one person's toggle
// shorten a chain another manager is responsible for would be surprising.
// An empty approver list means no sync: there is nobody whose setting said yes.

/** Per-manager setting: may their approvals be synced with the assignee's? */
export async function getDemoApprovalSync(userId: string): Promise<boolean> {
  if (!userId) return false;
  const row = await db.User.findByPk(userId, { attributes: ['demo_approval_sync'] } as never);
  return row ? row.get('demo_approval_sync') === true : false;
}

export async function setDemoApprovalSync(userId: string, enabled: boolean): Promise<void> {
  await db.User.update({ demo_approval_sync: enabled } as never, { where: { id: userId } as never });
}

/**
 * The approvers of this demo, and whether sync is active for it.
 *
 * Returns the approver list too, because both call sites need it anyway (to
 * notify them, or to check the caller is one of them) and it costs two queries
 * to build.
 */
export async function resolveDemoApprovalSync(assignedPerson: {
  id: string;
  department?: string | null;
} | undefined | null): Promise<{ enabled: boolean; approvers: ManagerRef[] }> {
  if (!assignedPerson || !assignedPerson.department) return { enabled: false, approvers: [] };

  const approvers = await approversFor({
    employeeId: assignedPerson.id,
    departmentName: assignedPerson.department,
    allManagers: await listDepartmentManagers()
  });
  if (!approvers.length) return { enabled: false, approvers };

  const rows = await db.User.findAll({
    where: { id: { [Op.in]: approvers.map((m) => m.id) } } as never,
    attributes: ['id', 'demo_approval_sync']
  });
  // A missing row (deleted mid-flight) counts as OFF: the default is off, and
  // an absent answer is not a yes.
  const enabled =
    rows.length === approvers.length && rows.every((r) => r.get('demo_approval_sync') === true);
  return { enabled, approvers };
}

/** Where an approved demo lands once BOTH sides are satisfied. */
export function approvedStatusFor(mode: string): 'ready_for_demo' | 'pending_backoffice' {
  // A virtual demo has no equipment to challan or dispatch, so it skips Back
  // Office entirely — same rule as the manager-approval route.
  return mode === 'virtual' ? 'ready_for_demo' : 'pending_backoffice';
}

/**
 * Tag each demo with whether sync is active for it, for the list view.
 *
 * The UI needs this per record (a manager may act first only on a synced
 * demo), and it cannot be computed client-side — it depends on every
 * approver's setting. Resolved once per distinct assignee, not per demo.
 */
export async function annotateApprovalSync<T extends { assigned_technical_person_id?: string }>(
  records: T[]
): Promise<T[]> {
  const ids = Array.from(new Set(records.map((r) => r.assigned_technical_person_id).filter((v): v is string => !!v)));
  if (!ids.length) return records.map((r) => ({ ...r, approval_sync: false }));

  // findUsersByIds, not a raw query: it resolves department through the
  // departments association the way every other call site sees it.
  const [people, allManagers] = await Promise.all([findUsersByIds(ids), listDepartmentManagers()]);
  const approversByPerson = await approversForMany(people, allManagers);

  const byPerson = new Map<string, boolean>();
  for (const [id, approvers] of approversByPerson) {
    // Same rule as resolveDemoApprovalSync: on only when there is an approver
    // and every one of them exists and has it on. An approver listed twice
    // counts as "not on", exactly as the one-row-per-approver check there does.
    const listedTwice = new Set(approvers.map((m) => m.id)).size !== approvers.length;
    byPerson.set(id, approvers.length > 0 && !listedTwice && approvers.every((m) => m.demoApprovalSync === true));
  }

  return records.map((r) => ({
    ...r,
    approval_sync: r.assigned_technical_person_id ? byPerson.get(r.assigned_technical_person_id) === true : false
  }));
}
