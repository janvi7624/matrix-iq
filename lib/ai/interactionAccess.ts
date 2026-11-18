import type { VisibilityScope } from '../departmentScope';

// Change C: reading a lead's conversation is a VISIBILITY question; adding to
// it is a WORK question. Those are two different rules in this codebase and
// the routes must not share one.
//
//   GET  /api/ai/leads/[id]/interactions   resolveVisibilityScope  (see)
//   POST /api/ai/leads/[id]/interactions   canWorkLead             (act)
//
// Why the asymmetry is correct, and not an oversight to be tidied away:
// resolveVisibilityScope is deliberately broad — it unions the viewer's own
// records with every active user in any department they manage and anyone who
// reports to them personally. A sales manager should be able to READ the
// conversation on a report's lead; that is the whole point of a manager being
// able to see it. They should not be able to post into it as though they were
// working it, because that writes history onto somebody else's lead and shows
// up later as if the rep had said it.
//
// The read half is pure and lives here. The write half delegates to
// leadStore.canWorkLead, which is async and DB-backed (it resolves
// seesAllLeads and ownership), so it cannot usefully be reimplemented —
// duplicating it is how the two answers drift apart.

export interface LeadOwnership {
  /** leads.created_by — a user id. */
  created_by: string | null;
  /** leads.assigned_to_id — a user id. */
  assigned_to_id: string | null;
}

/**
 * May this viewer READ the lead's interactions?
 *
 * Mirrors how the Leads list itself is filtered, so the conversation panel
 * cannot be a side door to a lead the list would not have shown. Matching on
 * ids, not usernames: VisibilityScope deals in user ids, and the two
 * vocabularies meeting by accident is a bug waiting to happen.
 *
 * Note it accepts EITHER the creator or the assignee being in scope. A lead
 * captured by one rep and assigned to another is visible to the managers of
 * both, which is the behaviour the rest of the module already has.
 */
export function canReadLeadInteractions(scope: VisibilityScope, lead: LeadOwnership): boolean {
  if (scope.seesOrgWide) return true;
  const allowed = scope.scopedUserIds;
  // scopedUserIds is null only when seesOrgWide is true; treat a null here as
  // "no ids", which fails closed rather than matching everything.
  if (!allowed) return false;
  if (lead.created_by && allowed.includes(lead.created_by)) return true;
  if (lead.assigned_to_id && allowed.includes(lead.assigned_to_id)) return true;
  return false;
}

/**
 * Which check each HTTP method on the interactions route must apply.
 *
 * Exported as data so the route cannot quietly use the wrong one, and so a
 * test can assert the asymmetry still exists. If somebody later "simplifies"
 * the route to use a single check for both methods, this and its test are
 * what should stop them.
 */
export const INTERACTION_ACCESS_PLAN = {
  GET: 'resolveVisibilityScope',
  POST: 'canWorkLead'
} as const;
