import { NextRequest, NextResponse } from 'next/server';
import { Op } from 'sequelize';
import { guardDailyReport, dailyReportErrorResponse, isGuardFailure } from '@/lib/dailyReportApi';
import { resolveEmployeeAccess } from '@/lib/dailyReportAccess';
import { listGemSalesProjects } from '@/lib/projectStore';
import { db } from '@/lib/db';

// GEM Sales daily report's dynamic option lists: the Sales Project picker
// and the "which internal team members" checkboxes. Gated like the AI
// report's tms-projects route — may this viewer edit this employee's report.
export async function GET(request: NextRequest) {
  const guard = await guardDailyReport(request, 'daily-report');
  if (isGuardFailure(guard)) return guard.response;
  const { viewer } = guard;
  const employeeId = request.nextUrl.searchParams.get('employeeId') || viewer.userId;

  try {
    const access = await resolveEmployeeAccess(viewer, employeeId);
    if (!access.canEdit) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    const [salesProjects, users] = await Promise.all([
      listGemSalesProjects(employeeId),
      db.User.findAll({ where: { status: 'active', id: { [Op.ne]: employeeId } } as never, attributes: ['id', 'name'], order: [['name', 'ASC']] })
    ]);
    return NextResponse.json({
      salesProjects,
      employees: users.map((u) => String(u.get('name') || '')).filter(Boolean)
    });
  } catch (error) {
    return dailyReportErrorResponse(error);
  }
}
