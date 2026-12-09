import { NextRequest, NextResponse } from 'next/server';
import { Op } from 'sequelize';
import { guardDailyReport, dailyReportErrorResponse, isGuardFailure } from '@/lib/dailyReportApi';
import { resolveEmployeeAccess } from '@/lib/dailyReportAccess';
import { listGemSalesProjects } from '@/lib/projectStore';
import { tmsProjectStore } from '@/lib/tmsProjectStore';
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

const KINDS: WorkLinkKind[] = ['sales_project', 'tms_project', 'marketing_request'];
const CLOSED_TMS = ['completed', 'cancelled'];
const CLOSED_MARKETING = ['draft', 'cancelled', 'rejected'];

async function tmsOptions(employeeId: string): Promise<WorkLinkOption[]> {
  // The employee's own projects (manager, creator, team member), then the
  // rest of their department's open projects — R&D / Robotics / AV staff
  // often help on a project they are not formally a member of.
  const [mine, employee] = await Promise.all([
    tmsProjectStore.listForMember(employeeId),
    db.User.findByPk(employeeId, { attributes: ['departmentId'] })
  ]);
  const mineIds = new Set(mine.map((p) => p.id));
  const departmentId = employee?.get('departmentId') as string | undefined;
  const others = departmentId
    ? await db.TmsProject.findAll({
        where: { department_id: departmentId, status: { [Op.notIn]: CLOSED_TMS } } as never,
        attributes: ['id', 'name', 'status'],
        order: [['name', 'ASC']]
      })
    : [];
  return [
    ...mine.filter((p) => !CLOSED_TMS.includes(p.status)).map((p) => ({ id: p.id, name: p.name, hint: p.department_name, mine: true })),
    ...others
      .filter((r) => !mineIds.has(r.get('id') as string))
      .map((r) => ({ id: r.get('id') as string, name: String(r.get('name') || ''), hint: 'Department project' }))
  ];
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
// this for") — the employee's sales projects, TMS projects or marketing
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
          const projects = await listGemSalesProjects(employeeId);
          options.sales_project = projects.map((p) => ({ id: p.id, name: p.name, hint: p.status }));
        } else if (kind === 'tms_project') {
          options.tms_project = await tmsOptions(employeeId);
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
