import { NextRequest, NextResponse } from 'next/server';
import { Op } from 'sequelize';
import { guardDailyReport, dailyReportErrorResponse, isGuardFailure } from '@/lib/dailyReportApi';
import { resolveEmployeeAccess } from '@/lib/dailyReportAccess';
import { listAssignedSalesProjects } from '@/lib/projectStore';
import { db } from '@/lib/db';
import type { WorkLinkKind } from '@/lib/dailyReportTemplates';

export interface WorkLinkOption {
  id: string;
  name: string;
  /** Short context under the name — status, department. */
  hint?: string;
  /** True for the employee's own (member / assigned / created) records — listed first. */
  mine?: boolean;
}

const KINDS: WorkLinkKind[] = ['sales_project', 'tms_task', 'marketing_request'];
const CLOSED_TMS = ['completed', 'cancelled'];
const CLOSED_TMS_TASK = ['completed', 'cancelled'];
const CLOSED_MARKETING = ['draft', 'cancelled', 'rejected'];

// R&D / Robotics / AV link a day's work to the TMS TASK it was for, not the
// whole project — the level the work actually happens at, and the same one
// AI already used. The employee's own assigned tasks come first, then the
// rest of their department's open tasks, since these teams routinely help on
// a task they are not the named assignee of.
//
// The project name rides along as the hint: task names ("Install rack B")
// are only meaningful next to the project they belong to.
async function tmsTaskOptions(employeeId: string): Promise<WorkLinkOption[]> {
  const employee = await db.User.findByPk(employeeId, { attributes: ['departmentId'] });
  const departmentId = employee?.get('departmentId') as string | undefined;

  const rows = await db.TmsTask.findAll({
    where: {
      status: { [Op.notIn]: CLOSED_TMS_TASK },
      [Op.or]: [{ assignee_id: employeeId }, ...(departmentId ? [{ department_id: departmentId }] : [])]
    } as never,
    attributes: ['id', 'name', 'status', 'assignee_id'],
    include: [{ model: db.TmsProject, as: 'project', attributes: ['name', 'status'] }],
    order: [['updated_at', 'DESC']],
    limit: 400
  });

  return rows
    // A task on a closed project is not work anyone is still doing.
    .filter((r) => {
      const project = r.get('project') as { get: (k: string) => unknown } | null;
      return !project || !CLOSED_TMS.includes(String(project.get('status') || ''));
    })
    .map((r) => {
      const project = r.get('project') as { get: (k: string) => unknown } | null;
      return {
        id: r.get('id') as string,
        name: String(r.get('name') || 'Untitled task'),
        hint: [String(project?.get('name') || ''), String(r.get('status') || '').replace(/_/g, ' ')].filter(Boolean).join(' · '),
        mine: r.get('assignee_id') === employeeId
      };
    })
    .sort((a, b) => Number(b.mine) - Number(a.mine));
}

async function marketingOptions(employeeId: string): Promise<WorkLinkOption[]> {
  const monthAgo = new Date(Date.now() - 30 * 86_400_000);
  const rows = await db.MarketingRequest.findAll({
    where: {
      status: { [Op.notIn]: CLOSED_MARKETING },
      [Op.or]: [{ assigned_to_id: employeeId }, { technical_assigned_to_id: employeeId }, { created_by: employeeId }],
      // Completed requests stay pickable for a month — follow-up work happens.
      [Op.and]: [{ [Op.or]: [{ status: { [Op.ne]: 'completed' } }, { updated_at: { [Op.gte]: monthAgo } }] }]
    } as never,
    attributes: ['id', 'title', 'status', 'assigned_to_id'],
    order: [['created_at', 'DESC']],
    limit: 300
  });
  return rows.map((r) => ({
    id: r.get('id') as string,
    name: String(r.get('title') || 'Untitled request'),
    hint: String(r.get('status') || '').replace(/_/g, ' '),
    mine: r.get('assigned_to_id') === employeeId
  }));
}

// What a daily-report entry can be linked to ("which project / request was
// this for") — the employee's sales projects, TMS tasks or marketing
// requests, by the kinds their template allows. Same access gate as the
// other daily-report option routes: may this viewer edit this employee's report.
export async function GET(request: NextRequest) {
  const guard = await guardDailyReport(request, 'daily-report');
  if (isGuardFailure(guard)) return guard.response;
  const { viewer } = guard;
  const employeeId = request.nextUrl.searchParams.get('employeeId') || viewer.userId;
  const kinds = (request.nextUrl.searchParams.get('kinds') || '').split(',').filter((k): k is WorkLinkKind => KINDS.includes(k as WorkLinkKind));

  try {
    const access = await resolveEmployeeAccess(viewer, employeeId);
    if (!access.canEdit) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    const options: Partial<Record<WorkLinkKind, WorkLinkOption[]>> = {};
    await Promise.all(
      kinds.map(async (kind) => {
        if (kind === 'sales_project') {
          const projects = await listAssignedSalesProjects(employeeId);
          options.sales_project = projects.map((p) => ({ id: p.id, name: p.name, hint: p.status }));
        } else if (kind === 'tms_task') {
          options.tms_task = await tmsTaskOptions(employeeId);
        } else {
          options.marketing_request = await marketingOptions(employeeId);
        }
      })
    );
    return NextResponse.json({ options });
  } catch (error) {
    return dailyReportErrorResponse(error);
  }
}
