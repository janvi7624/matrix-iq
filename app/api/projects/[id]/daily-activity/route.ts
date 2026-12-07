import { NextRequest, NextResponse } from 'next/server';
import { QueryTypes } from 'sequelize';
import { getViewerContext } from '@/lib/viewerContext';
import { canAccessProject, findProjectById } from '@/lib/projectStore';
import { apiErrorResponse } from '@/lib/apiError';
import { sequelize } from '@/lib/db';

// Daily-report entries (GEM Sales and any other template that links rows via
// sales_project_id) logged against this Sales Project — shown on the
// project's page as its task log. Same access rule as the project itself.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  try {
    const project = await findProjectById(id);
    if (!project) return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    if (!(await canAccessProject(viewer.username, project))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    const rows = await sequelize.query<{ entry_id: string; report_id: string; report_date: string; submission_status: string; template_key: string; employee_name: string | null; data: Record<string, unknown> }>(
      `SELECT e.id AS entry_id, r.id AS report_id, r.report_date, r.submission_status, r.template_key, u.name AS employee_name, e.data
         FROM daily_report_entries e
         JOIN daily_reports r ON r.id = e.report_id
         LEFT JOIN users u ON u.id = r.employee_id
        WHERE e.data->>'sales_project_id' = :id
        ORDER BY r.report_date DESC, e.position ASC
        LIMIT 500`,
      { replacements: { id }, type: QueryTypes.SELECT }
    );
    return NextResponse.json({ entries: rows });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
