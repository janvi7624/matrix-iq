// Change C: reading a lead's conversation is a VISIBILITY question; adding to
// it is a WORK question. Those are two different rules in this codebase and
// the routes must not share one.
//
//   GET  /api/ai/leads/[id]/interactions   leadStore.canViewLead   (see)
//   POST /api/ai/leads/[id]/interactions   leadStore.canWorkLead   (act)
//
// Why the asymmetry is correct, and not an oversight to be tidied away:
// lead visibility is deliberately broad — resolveVisibilityScope unions the
// viewer's own records with every active user in any department they manage
// and anyone who reports to them personally. A sales manager should be able
// to READ the conversation on a report's lead; that is the whole point of a
// manager being able to see it. They should not be able to post into it as
// though they were working it, because that writes history onto somebody
// else's lead and shows up later as if the rep had said it.
//
// NEITHER CHECK IS IMPLEMENTED HERE, on purpose. Both live in lib/leadStore,
// where the leads table's own semantics live:
//
//   canViewLead  runs the Leads list's own filter (leadVisibilityWhere)
//                against a single id, so the conversation panel cannot become
//                a side door to a lead the list would not have shown.
//   canWorkLead  resolves seesAllLeads and record ownership.
//
// An earlier version of this file reimplemented the read rule as a pure
// predicate over { created_by, assigned_to_id }. It was removed because those
// field names mean USER IDS on the table row and USERNAMES on LeadRecord, so
// a fresh predicate is a coin flip on which vocabulary it receives — and the
// wrong guess fails silently in whichever direction the arms happen to sit.
// See the note on canViewLead.

/**
 * Which check each HTTP method on the interactions route must apply.
 *
 * Exported as data so the route cannot quietly use the wrong one, and so a
 * test can assert the asymmetry still exists. If somebody later "simplifies"
 * the route to a single check for both methods, this and its test are what
 * should stop them.
 */
export const INTERACTION_ACCESS_PLAN = {
  GET: 'canViewLead',
  POST: 'canWorkLead'
} as const;
