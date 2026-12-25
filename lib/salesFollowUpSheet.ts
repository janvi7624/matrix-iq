import { Op } from 'sequelize';
import { db } from './db';
import { STAGE_LABEL } from './projectStages';
import { FOLLOW_UP_DAYS } from './followUp';
import { LEAD_CLOSED_OUTCOMES, type ProjectStage } from './types';
import { SALES_DEPARTMENTS } from './technicalRoles';
import { listDepartmentManagers } from './departmentStore';
import { listDesignFollowUps, type DesignFollowUp } from './imd/designStore';

// The Sales "Everyday Follow-up Sheet": everything a sales person has to
// follow up on TODAY, in one checklist — emailed every morning
// (lib/salesFollowUpSheetJob.ts) and filled in at /follow-ups, where each
// line takes the follow-up feedback and the next date.
//
//   Deals       open projects they own whose Next Follow-up Date is today
//               or already past
//   Call-backs  leads assigned to them with a call-back date today or past
//               (not yet a project, not closed)
//   Leads       leads assigned to them that have never been called at all
//               (no outcome recorded, no call-back booked) — the step BEFORE
//               a call-back exists, which is why they appeared on no sheet
//   Quotations  quotations they prepared, sent to the client, with no
//               follow-up logged for FOLLOW_UP_DAYS (lib/followUp.ts)

export const FOLLOW_UP_SHEET_MODULE_KEY = 'follow-ups';

export function isSalesDepartment(department: string | null | undefined): boolean {
  return !!department && SALES_DEPARTMENTS.includes(department);
}

export interface SheetDeal {
  id: string;
  name: string;
  client: string;
  stage: string;
  dueDate: string;
  daysOverdue: number;
}

export interface SheetCallback {
  id: string;
  name: string;
  company: string;
  phone: string;
  dueDate: string;
  daysOverdue: number;
  lastRemark: string;
}

/** A lead assigned to this person with no call outcome recorded yet. */
export interface SheetLead {
  id: string;
  name: string;
  company: string;
  phone: string;
  /** Date the lead was assigned — what "waiting" is measured from. */
  assignedOn: string;
  daysWaiting: number;
  source: string;
}

export interface SheetQuotation {
  id: string;
  number: string;
  client: string;
  total: number;
  lastFollowUp: string;
  daysSince: number;
}

export interface FollowUpSheet {
  date: string;
  deals: SheetDeal[];
  callbacks: SheetCallback[];
  leads: SheetLead[];
  quotations: SheetQuotation[];
  /** Interior designs needing action (lib/imd/designStore listDesignFollowUps). Optional: older callers and stored sheets omit it. */
  designs?: DesignFollowUp[];
}

export function sheetItemCount(sheet: FollowUpSheet): number {
  return sheet.deals.length + sheet.callbacks.length + sheet.leads.length + sheet.quotations.length + (sheet.designs?.length ?? 0);
}

const DAY_MS = 24 * 60 * 60 * 1000;
function daysBetween(fromIsoDate: string, toIsoDate: string): number {
  return Math.round((Date.parse(`${toIsoDate}T00:00:00Z`) - Date.parse(`${fromIsoDate}T00:00:00Z`)) / DAY_MS);
}
const dateOnly = (v: unknown): string => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : '');

/** One sales person's checklist for `today` (an IST yyyy-mm-dd). */
export async function buildFollowUpSheet(user: { id: string; username: string }, today: string, now = new Date()): Promise<FollowUpSheet> {
  const [projectRows, leadRows, uncalledLeadRows, quotationRows] = await Promise.all([
    db.Project.findAll({
      where: {
        created_by: user.id,
        status: { [Op.in]: ['active', 'on_hold'] },
        // Stage Closed Lost on a project whose status was never flipped is
        // still a closed deal.
        stage: { [Op.notIn]: ['closed_lost', 'completed'] },
        next_follow_up_date: { [Op.ne]: null, [Op.lte]: today }
      } as never,
      attributes: ['id', 'project_name', 'client_name', 'company', 'stage', 'next_follow_up_date'],
      order: [['next_follow_up_date', 'ASC']]
    }),
    db.Lead.findAll({
      where: {
        assigned_to_id: user.id,
        project_id: null,
        callback_at: { [Op.ne]: null, [Op.lte]: today },
        call_outcome: { [Op.notIn]: [...LEAD_CLOSED_OUTCOMES] }
      } as never,
      attributes: ['id', 'name', 'company', 'mobile', 'callback_at', 'call_remark'],
      order: [['callback_at', 'ASC']]
    }),
    // Never called: no outcome recorded AND no call-back booked. The
    // call-back query above owns every lead that HAS a date, so the two
    // lists can never show the same lead twice.
    //
    // call_outcome is NEVER null on a real row — an uncalled lead carries the
    // empty string, which is how the column is written on capture. Matching
    // on null alone returned nothing at all. Both are tested so a future row
    // that does leave it null still shows up.
    db.Lead.findAll({
      where: {
        assigned_to_id: user.id,
        project_id: null,
        callback_at: null,
        [Op.or]: [{ call_outcome: null }, { call_outcome: '' }]
      } as never,
      attributes: ['id', 'name', 'company', 'mobile', 'source', 'assigned_at', 'created_at'],
      order: [['created_at', 'ASC']]
    }),
    db.Quotation.findAll({
      where: {
        status: 'sent',
        [Op.or]: [{ prepared_by_user_id: user.id }, { prepared_by_user_id: null, created_by: user.id }]
      } as never,
      attributes: ['id', 'quotation_number', 'client_name', 'client_company', 'total', 'created_at', 'last_follow_up_at', 'project_id']
    })
  ]);

  // A quotation whose project is already Won / Lost is a decided deal — no
  // follow-up for it on the sheet.
  const quotationProjectIds = [...new Set(quotationRows.map((r) => r.get('project_id') as string | null).filter(Boolean))] as string[];
  const closedProjectIds = new Set(
    quotationProjectIds.length
      ? (await db.Project.findAll({ where: { id: { [Op.in]: quotationProjectIds }, status: { [Op.in]: ['won', 'lost'] } } as never, attributes: ['id'] })).map((r) => r.get('id') as string)
      : []
  );
  const openQuotationRows = quotationRows.filter((r) => !closedProjectIds.has(r.get('project_id') as string));

  // A deal whose quotations were all rejected is closed — off the sheet.
  const dealIds = projectRows.map((r) => r.get('id') as string);
  const rejectedDealIds = new Set<string>();
  if (dealIds.length) {
    const quoteRows = await db.Quotation.findAll({ where: { project_id: { [Op.in]: dealIds } } as never, attributes: ['project_id', 'status'] });
    const byProject = new Map<string, string[]>();
    for (const q of quoteRows) {
      const pid = q.get('project_id') as string;
      byProject.set(pid, [...(byProject.get(pid) || []), q.get('status') as string]);
    }
    for (const [pid, statuses] of byProject) if (statuses.every((st) => st === 'rejected')) rejectedDealIds.add(pid);
  }
  const deals: SheetDeal[] = projectRows.filter((r) => !rejectedDealIds.has(r.get('id') as string)).map((r) => {
    const due = dateOnly(r.get('next_follow_up_date'));
    const company = (r.get('company') as string) || '';
    const clientName = (r.get('client_name') as string) || '';
    return {
      id: r.get('id') as string,
      name: (r.get('project_name') as string) || company || clientName || 'Untitled deal',
      client: [clientName, company].filter(Boolean).join(' · '),
      stage: STAGE_LABEL[r.get('stage') as ProjectStage] || (r.get('stage') as string) || '',
      dueDate: due,
      daysOverdue: Math.max(0, daysBetween(due, today))
    };
  });

  const callbacks: SheetCallback[] = leadRows.map((r) => {
    const due = dateOnly(r.get('callback_at'));
    return {
      id: r.get('id') as string,
      name: (r.get('name') as string) || 'Lead',
      company: (r.get('company') as string) || '',
      phone: (r.get('mobile') as string) || '',
      dueDate: due,
      daysOverdue: Math.max(0, daysBetween(due, today)),
      lastRemark: (r.get('call_remark') as string) || ''
    };
  });

  const leads: SheetLead[] = uncalledLeadRows.map((r) => {
    // assigned_at is null on leads assigned before that column existed, so
    // created_at stands in — otherwise those rows would show "0 days".
    const from = dateOnly(r.get('assigned_at')) || dateOnly(r.get('created_at'));
    return {
      id: r.get('id') as string,
      name: (r.get('name') as string) || 'Lead',
      company: (r.get('company') as string) || '',
      phone: (r.get('mobile') as string) || '',
      assignedOn: from,
      daysWaiting: Math.max(0, daysBetween(from, today)),
      source: (r.get('source') as string) || ''
    };
  });

  const quotations: SheetQuotation[] = openQuotationRows
    .map((r) => {
      const anchor = (r.get('last_follow_up_at') as string | Date | null) || (r.get('created_at') as string | Date);
      const since = Math.floor((now.getTime() - new Date(anchor).getTime()) / DAY_MS);
      return {
        id: r.get('id') as string,
        number: (r.get('quotation_number') as string) || '',
        client: [(r.get('client_name') as string) || '', (r.get('client_company') as string) || ''].filter(Boolean).join(' · '),
        total: Number(r.get('total')) || 0,
        lastFollowUp: r.get('last_follow_up_at') ? dateOnly(r.get('last_follow_up_at')) : '',
        daysSince: since
      };
    })
    .filter((q) => q.daysSince >= FOLLOW_UP_DAYS)
    .sort((a, b) => b.daysSince - a.daysSince);

  // Never let the interior module break the sheet (e.g. tables not yet migrated).
  const designs = await listDesignFollowUps(user.id, now).catch(() => [] as DesignFollowUp[]);

  return { date: today, deals, callbacks, leads, quotations, designs };
}

/** Active members of the Sales departments, with an email address or not. */
export async function listSalesTeam(): Promise<{ id: string; username: string; name: string; email: string; department: string }[]> {
  const rows = await db.User.findAll({
    where: { department: { [Op.in]: SALES_DEPARTMENTS } } as never,
    attributes: ['id', 'username', 'name', 'email', 'status', 'department']
  });
  return rows
    .filter((r) => r.get('status') !== 'inactive')
    .map((r) => ({
      id: r.get('id') as string,
      username: r.get('username') as string,
      name: (r.get('name') as string) || (r.get('username') as string),
      email: (r.get('email') as string) || '',
      department: (r.get('department') as string) || ''
    }));
}

// ---------------------------------------------------------------------------
// Manager / admin view — "whose follow-ups are still pending".
//
// The sheet itself stays personal (one person's own items, saved through
// their own records). This only answers the supervision question, and it
// answers it by running the SAME buildFollowUpSheet per person rather than a
// second, team-shaped query that could drift from it.
// ---------------------------------------------------------------------------

export interface TeamFollowUpMember {
  id: string;
  username: string;
  name: string;
  department: string;
  sheet: FollowUpSheet;
  pending: number;
}

/**
 * The sales people this viewer may oversee: everyone for a privileged role,
 * otherwise the members of whichever Sales departments they manage (per
 * Department Master). An empty list means "no team view for you".
 */
export async function visibleFollowUpTeam(viewer: { username: string; isPrivileged: boolean }): Promise<{ id: string; username: string; name: string; email: string; department: string }[]> {
  const team = await listSalesTeam();
  if (viewer.isPrivileged) return team;
  const managersByDepartment = await listDepartmentManagers();
  const managed = SALES_DEPARTMENTS.filter((d) => (managersByDepartment[d] || []).some((m) => m.username === viewer.username));
  if (!managed.length) return [];
  return team.filter((m) => managed.includes(m.department));
}

/**
 * One sheet per team member, heaviest first. People with nothing pending are
 * dropped — a supervision list is about what is outstanding, and keeping the
 * empty rows would bury the people who need chasing.
 *
 * Cost note: this runs buildFollowUpSheet per member, so it is four queries
 * each. That is deliberate (one builder, no duplicate logic) and fine for an
 * on-demand manager view; it is not something to put on a dashboard that
 * loads for everyone.
 */
export async function buildTeamFollowUpSheets(
  viewer: { username: string; isPrivileged: boolean },
  today: string,
  now = new Date()
): Promise<TeamFollowUpMember[]> {
  const team = await visibleFollowUpTeam(viewer);
  const members = await Promise.all(
    team.map(async (m) => {
      const sheet = await buildFollowUpSheet({ id: m.id, username: m.username }, today, now);
      return { id: m.id, username: m.username, name: m.name, department: m.department, sheet, pending: sheetItemCount(sheet) };
    })
  );
  return members.filter((m) => m.pending > 0).sort((a, b) => b.pending - a.pending || a.name.localeCompare(b.name));
}
