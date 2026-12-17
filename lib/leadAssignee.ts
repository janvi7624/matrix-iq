import { db } from './db';
import { SALES_DEPARTMENTS } from './technicalRoles';

/**
 * Who a lead may be assigned to.
 *
 * A lead is sales work. Routing one to an Accounts clerk, an engineer or an
 * HR coordinator puts it in a queue nobody calls from, and it silently rots
 * there — the rep never sees it and the manager's pipeline still counts it.
 * The assignment dropdown has always narrowed the list to sales departments,
 * but nothing checked the id that came BACK, so any caller that posted a
 * different user id (a stale tab, a scripted request, another entry point
 * that never knew the rule) was obeyed. This module is that missing check,
 * written once so the list and the write can never drift apart.
 *
 * Deliberately about the ASSIGNEE'S department, not the assigner's. The old
 * dropdown also offered "anyone in a department this viewer manages", which
 * reads reasonably until a Technical manager uses it to route leads to their
 * own engineers — exactly the outcome this is meant to prevent. The rule is
 * now the same no matter who is doing the assigning.
 */

export class LeadAssigneeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LeadAssigneeError';
  }
}

export interface AssigneeCandidate {
  status: string;
  department: string;
}

/** The department test on its own, for filtering a list already in hand. */
export function isSalesPerson(user: AssigneeCandidate): boolean {
  return user.status === 'active' && SALES_DEPARTMENTS.includes(user.department);
}

/**
 * Does this deployment have a sales department at all?
 *
 * The escape hatch, and the reason this is a query rather than a constant.
 * An organisation that calls its sales team something else ("Business
 * Development", "Inside Sales") has nobody matching SALES_DEPARTMENTS, and a
 * strict rule would make lead assignment impossible for them — every name in
 * the dropdown rejected on submit. Where no sales department exists the rule
 * stands down and any active user may receive a lead, which is exactly what
 * the dropdown already did via its own `usedFallback` branch. Where a sales
 * department DOES exist, the rule binds.
 */
export async function salesTeamExists(): Promise<boolean> {
  const count = await db.User.count({
    where: { department: SALES_DEPARTMENTS, status: 'active' } as never
  });
  return count > 0;
}

/**
 * Throws unless `assigneeId` may hold a lead. Call with a non-empty id only —
 * an empty assignee means "unassign", which is always allowed.
 *
 * Enforced inside assignLeads() (lib/leadStore.ts), the single write path for
 * lead ownership, so every caller is covered rather than each remembering.
 */
export async function assertLeadAssignee(assigneeId: string): Promise<void> {
  const user = await db.User.findByPk(assigneeId, {
    attributes: ['id', 'name', 'username', 'status', 'department']
  } as never);
  if (!user) throw new LeadAssigneeError('That account no longer exists.');

  const candidate = { status: user.get('status') as string, department: (user.get('department') as string) || '' };
  if (candidate.status !== 'active') {
    throw new LeadAssigneeError('Cannot assign leads to a deactivated account.');
  }
  if (isSalesPerson(candidate)) return;

  // Not a sales person. Only let it through if this deployment has no sales
  // department for them to have been in — see salesTeamExists above.
  if (!(await salesTeamExists())) return;

  const who = (user.get('name') as string) || (user.get('username') as string);
  const where = candidate.department ? `is in ${candidate.department}` : 'has no department set';
  throw new LeadAssigneeError(`Leads can only be assigned to the sales team. ${who} ${where}.`);
}
