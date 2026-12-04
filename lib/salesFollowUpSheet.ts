import { Op } from 'sequelize';
import { db } from './db';
import { STAGE_LABEL } from './projectStages';
import { FOLLOW_UP_DAYS } from './followUp';
import { LEAD_CLOSED_OUTCOMES, type ProjectStage } from './types';
import { SALES_DEPARTMENTS } from './technicalRoles';

// The Sales "Everyday Follow-up Sheet": everything a sales person has to
// follow up on TODAY, in one checklist — emailed every morning
// (lib/salesFollowUpSheetJob.ts) and filled in at /follow-ups, where each
// line takes the follow-up feedback and the next date.
//
//   Deals       open projects they own whose Next Follow-up Date is today
//               or already past
//   Call-backs  leads assigned to them with a call-back date today or past
//               (not yet a project, not closed)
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
  quotations: SheetQuotation[];
}

export function sheetItemCount(sheet: FollowUpSheet): number {
  return sheet.deals.length + sheet.callbacks.length + sheet.quotations.length;
}

const DAY_MS = 24 * 60 * 60 * 1000;
function daysBetween(fromIsoDate: string, toIsoDate: string): number {
  return Math.round((Date.parse(`${toIsoDate}T00:00:00Z`) - Date.parse(`${fromIsoDate}T00:00:00Z`)) / DAY_MS);
}
const dateOnly = (v: unknown): string => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : '');

/** One sales person's checklist for `today` (an IST yyyy-mm-dd). */
export async function buildFollowUpSheet(user: { id: string; username: string }, today: string, now = new Date()): Promise<FollowUpSheet> {
  const [projectRows, leadRows, quotationRows] = await Promise.all([
    db.Project.findAll({
      where: {
        created_by: user.id,
        status: { [Op.in]: ['active', 'on_hold'] },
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
    db.Quotation.findAll({
      where: {
        status: 'sent',
        [Op.or]: [{ prepared_by_user_id: user.id }, { prepared_by_user_id: null, created_by: user.id }]
      } as never,
      attributes: ['id', 'quotation_number', 'client_name', 'client_company', 'total', 'created_at', 'last_follow_up_at']
    })
  ]);

  const deals: SheetDeal[] = projectRows.map((r) => {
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

  const quotations: SheetQuotation[] = quotationRows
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

  return { date: today, deals, callbacks, quotations };
}

/** Active members of the Sales departments, with an email address or not. */
export async function listSalesTeam(): Promise<{ id: string; username: string; name: string; email: string }[]> {
  const rows = await db.User.findAll({
    where: { department: { [Op.in]: SALES_DEPARTMENTS } } as never,
    attributes: ['id', 'username', 'name', 'email', 'status']
  });
  return rows
    .filter((r) => r.get('status') !== 'inactive')
    .map((r) => ({
      id: r.get('id') as string,
      username: r.get('username') as string,
      name: (r.get('name') as string) || (r.get('username') as string),
      email: (r.get('email') as string) || ''
    }));
}
