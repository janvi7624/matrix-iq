import { NextRequest, NextResponse } from 'next/server';
import { getTmsViewer, requireTmsAction } from '@/lib/tmsAccess';
import { tmsTaskStore, canAccessTask } from '@/lib/tmsTaskStore';
import { apiErrorResponse } from '@/lib/apiError';
import { db } from '@/lib/db';
import { RETIRED_TMS_PROJECT_LINK_FIELD } from '@/lib/dailyReportTemplates';
import { Op } from 'sequelize';

// The task detail page's "Linked Daily Reports" panel — every daily-report
// entry anyone has filed against this task, across every reporting date.
//
// TWO link fields, because two mechanisms write them:
//   tms_task_id         AI's task picker (lib/aiTmsTaskLink.ts), which also
//                       mirrors the task's status and progress onto the row;
//   linked_tms_task_id  the generic work link (lib/dailyReportTemplates.ts)
//                       that AV, R&D and Robotics now use. These rows carry
//                       no mirrored task fields, so their own "what was
//                       done" text is what the panel shows.
// Both are read here so the panel is the one place a manager sees the day's
// work on a task, whichever department filed it.
//
// Plus a THIRD, read-only field: linked_tms_project_id, the retired
// project-level link that AV/R&D/Robotics used before they moved to the task
// picker. Those rows name a PROJECT, and a project has many tasks, so there
// is no single correct task to attribute them to — rather than guess (or
// rewrite the rows, which would be a production data change), every task
// under that project shows them, flagged scope: 'project' so the panel can
// label them as project-level rather than passing them off as this task's
// own. Reading them here is what keeps already-filed history from vanishing
// when the project's own Daily Reports tab went away. New entries can no
// longer be written this way — normalizeWorkLink strips the field on re-save
// — so this set only ever shrinks.
//
// A task may accumulate many of these over the weeks it's open; each keeps
// its own reporting date and notes rather than being folded into one running
// total, since "what did Tuesday actually say" is exactly what a manager
// reviewing this panel wants to be able to answer.
//
// Same gate as the task's own detail route (requireTmsAction 'view' +
// canAccessTask) — this is TMS task data being read from a TMS task page,
// so TMS's own access rule is what governs it, not Daily Report's.

/** The first non-empty descriptive field a row carries — it differs by template. */
function firstText(data: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = data[key];
    const text = Array.isArray(value) ? value.join(', ') : typeof value === 'string' ? value.trim() : '';
    if (text) return text;
  }
  return '';
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getTmsViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await requireTmsAction(viewer, 'tms-tasks', 'view'))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { id } = await params;

  try {
    const task = await tmsTaskStore.findById(id);
    if (!task) return NextResponse.json({ error: 'Task not found' }, { status: 404 });
    if (!(await canAccessTask(viewer, task))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    // Only a real project id joins the legacy clause; a task with no project
    // must not match rows whose field is null/empty.
    const projectId = (task.project_id || '').trim();
    const linkClauses: Record<string, string>[] = [{ 'data.tms_task_id': id }, { 'data.linked_tms_task_id': id }];
    if (projectId) linkClauses.push({ [`data.${RETIRED_TMS_PROJECT_LINK_FIELD}`]: projectId });

    const rows = await db.DailyReportEntry.findAll({
      where: { [Op.or]: linkClauses } as never,
      include: [
        {
          model: db.DailyReport,
          as: 'report',
          attributes: ['id', 'report_date', 'employee_id'],
          include: [{ model: db.User, as: 'employee', paranoid: false, attributes: ['id', 'name', 'username'] }]
        }
      ],
      order: [[{ model: db.DailyReport, as: 'report' }, 'report_date', 'DESC']]
    });

    const entries = rows
      .map((row) => {
        const data = (row.get('data') as Record<string, unknown>) ?? {};
        const report = row.get('report') as unknown as { get: (k: string) => unknown } | null;
        if (!report) return null;
        const employee = report.get('employee') as { get: (k: string) => unknown } | null;
        const ownLink = data.tms_task_id === id || data.linked_tms_task_id === id;
        return {
          scope: ownLink ? ('task' as const) : ('project' as const),
          projectName: ownLink ? '' : task.project_name || '',
          reportId: report.get('id') as string,
          reportDate: report.get('report_date') as string,
          employeeName: (employee?.get('name') as string) || (employee?.get('username') as string) || '',
          notes: firstText(data, ['notes', 'work_done', 'completed_work', 'task_details', 'work_progress', 'remarks']),
          status: (data.tms_status_label as string) || (data.status as string) || (data.current_status as string) || '',
          progressPercent: (data.tms_progress_percent as string) || ''
        };
      })
      .filter((e): e is NonNullable<typeof e> => e !== null);

    return NextResponse.json({ entries });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
