import { LeadRecord, ProjectRecord, QuotationRecord } from './types';
import { SALES_DEPARTMENTS } from './technicalRoles';
import { isLeadUnattended } from './followUp';

// Plain data/helpers only — no db import, so the Dashboard client component
// can pull the SalesTeamSummaryRow type straight out of here.

// Manager / Admin / Super Admin on the SALES side get a reshaped Dashboard
// top row: "Needs Your Attention" narrowed to requests actually pending
// someone's decision, everything date-driven split out into its own "Due"
// panel, and the Recent Projects / Recent Quotations cards replaced by the
// Sales Team Summary table.
//
// Deliberately NOT lib/targetAccess.ts's canManageTargets, close as the
// question is: that helper ends in `if (viewer.isPrivileged) return true`,
// and the seeded `manager` role IS isPrivileged (lib/roleStore.ts's
// SEED_ROLES) — reusing it would hand this Sales layout to an HR or
// Technical manager as well. Sales-side membership has to be established
// positively here: org-wide visibility (Admin / Super Admin), the viewer's
// own department, or Department Master listing them as a manager of one.
const SALES_LEADERSHIP_ROLES = ['manager', 'admin', 'superadmin'];

export function isSalesLeadership(input: {
  role: string;
  username: string;
  department: string;
  // hasCapability(role, 'viewAllDepartments') — resolved by the caller,
  // which keeps this function free of a db import.
  seesOrgWide: boolean;
  managersByDepartment: Record<string, { username: string }[]>;
}): boolean {
  if (!SALES_LEADERSHIP_ROLES.includes(input.role)) return false;
  if (input.seesOrgWide) return true;
  if (SALES_DEPARTMENTS.includes(input.department)) return true;
  return SALES_DEPARTMENTS.some((name) => (input.managersByDepartment[name] || []).some((m) => m.username === input.username));
}

// One row per member of the Sales roster, reading left to right as the
// funnel they actually work: Lead -> To Call -> Enquiry -> Quotation ->
// Billing -> Won/Lost, with Unattended flagging the part of the call queue
// that has gone past its SLA.
export interface SalesTeamSummaryRow {
  id: string;
  username: string;
  name: string;
  leads: number;
  /** Assigned to them, nobody has logged the qualification call yet. */
  toCall: number;
  /** The overdue slice of that queue — a SUBSET of toCall, not a separate pile. */
  unattended: number;
  enquiries: number;
  quotations: number;
  billing: number;
  won: number;
  lost: number;
}

// Built entirely from rows the Dashboard route has already fetched for its
// other numbers (leads, projects, quotations) — no query of its own beyond
// the roster, in keeping with that route's one-round-trip design. Every
// collection is walked once and credited through a username map, rather than
// re-filtering all three per member.
//
// Scope is inherited, not re-derived: the roster is already clamped to the
// viewer's visibility scope by listSalesTeamRoster, and nothing outside it
// can be credited, so a department-scoped Sales manager only ever sees their
// own team's figures here.
export function buildSalesTeamSummary(
  roster: { id: string; username: string; name: string }[],
  leads: Pick<
    LeadRecord,
    | 'created_by'
    | 'assigned_to'
    | 'assigned_to_id'
    | 'assigned_at'
    | 'created_at'
    | 'follow_up_actions'
    | 'project_id'
    | 'call_outcome'
    | 'called_at'
    | 'callback_at'
  >[],
  projects: Pick<ProjectRecord, 'id' | 'created_by' | 'status'>[],
  quotations: Pick<QuotationRecord, 'created_by' | 'status' | 'project_id' | 'total' | 'prepared_by' | 'prepared_by_user_id'>[]
): SalesTeamSummaryRow[] {
  const byUsername = new Map<string, SalesTeamSummaryRow>();
  const usernameById = new Map<string, string>();
  const usernameByName = new Map<string, string>();
  const rows: SalesTeamSummaryRow[] = roster.map((member) => {
    const row: SalesTeamSummaryRow = {
      id: member.id,
      username: member.username,
      name: member.name || member.username,
      leads: 0,
      toCall: 0,
      unattended: 0,
      enquiries: 0,
      quotations: 0,
      billing: 0,
      won: 0,
      lost: 0
    };
    byUsername.set(member.username, row);
    usernameById.set(member.id, member.username);
    if (member.name) usernameByName.set(member.name, member.username);
    return row;
  });
  if (!rows.length) return rows;

  // Lead: whose desk the lead is on — its assignee, falling back to whoever
  // captured it while it's still unassigned. Same attribution
  // computeMetaLeadAnalytics uses for its per-user breakdown, so the two
  // never disagree about who a lead belongs to.
  //
  // To Call / Unattended are the SAME queue the Leads module shows, counted
  // here per rep: "to call" is leadNeedsCall in components/LeadsView.tsx
  // (handed to someone, no call logged, not already a project) and
  // "unattended" is lib/followUp.ts's isLeadUnattended — the slice of that
  // queue past the call-back date or the SLA. Unattended is therefore a
  // subset of To Call, not a column to add to it. Both are credited to the
  // ASSIGNEE only: neither question has an answer for a lead nobody owns
  // yet (that is the manager's "To Assign" queue instead).
  for (const lead of leads) {
    const row = byUsername.get(lead.assigned_to || lead.created_by);
    if (row) row.leads += 1;

    const owner = lead.assigned_to ? byUsername.get(lead.assigned_to) : undefined;
    if (!owner) continue;
    if (!lead.call_outcome && !lead.project_id) owner.toCall += 1;
    if (isLeadUnattended(lead)) owner.unattended += 1;
  }

  // Enquiry: a Project row — what a lead is promoted into once it's a real
  // opportunity. Credited to created_by, which IS a sales project's sales
  // person (see lib/projectSalesOwner.ts's header: the sales_person column
  // is only a label). Won/Lost come off the same pass.
  //
  // A project that is Won or Lost has left the pipeline: it moves out of
  // Enquiry into the Won / Lost column, so the funnel shrinks as deals
  // close instead of every closed deal being counted twice.
  const wonProjectIds = new Set<string>();
  const closedProjectIds = new Set<string>();
  for (const project of projects) {
    if (project.status === 'won') wonProjectIds.add(project.id);
    if (project.status === 'won' || project.status === 'lost') closedProjectIds.add(project.id);
    const row = byUsername.get(project.created_by);
    if (!row) continue;
    if (project.status === 'won') row.won += 1;
    else if (project.status === 'lost') row.lost += 1;
    else row.enquiries += 1;
  }

  // Billing: lib/salesAchievement.ts's qualifying rule re-applied to rows
  // already in memory rather than paid for as a second query — an approved
  // quotation, attached to a project, where that project is won.
  //
  // Simple rule: a quotation counts for whoever it NAMES as the salesperson
  // (prepared_by_user_id, falling back to the prepared_by name when the id
  // wasn't captured — a legacy quotation) — never quotation.created_by,
  // which is just whoever's session physically submitted the form. Maulik
  // or Khushi filing a quote "as Mahendra" must land in Mahendra's row only,
  // regardless of who typed it (lib/quotationOnBehalf.ts). created_by is
  // the last resort, for a quotation old enough to have neither field set.
  // lib/salesAchievement.ts applies the identical rule, so a person's
  // Billing here and their achievement under Target Details still agree.
  for (const quotation of quotations) {
    const owner =
      (quotation.prepared_by_user_id && usernameById.get(quotation.prepared_by_user_id)) ||
      (quotation.prepared_by && usernameByName.get(quotation.prepared_by)) ||
      quotation.created_by;
    const row = byUsername.get(owner);
    if (!row) continue;
    // Quotation = still in play. One on a Won project becomes Billing (when
    // approved); one on a Lost project is gone from the pipeline.
    if (!quotation.project_id || !closedProjectIds.has(quotation.project_id)) row.quotations += 1;
    if (quotation.status === 'approved' && quotation.project_id && wonProjectIds.has(quotation.project_id)) {
      row.billing += Number(quotation.total) || 0;
    }
  }

  // Biggest contributor first — the roster itself arrives name-sorted, which
  // tells a manager nothing at a glance. Name breaks ties so the order is
  // stable for a team with no billing yet.
  return rows.sort((a, b) => (b.billing - a.billing) || a.name.localeCompare(b.name));
}
