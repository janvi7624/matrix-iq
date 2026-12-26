import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { db } from '@/lib/db';
import { canAccessProject, findProjectById } from '@/lib/projectStore';
import { ImdError } from '@/lib/imd/catalogStore';
import { createDesign, listDesigns } from '@/lib/imd/designStore';

// GET ?projectId= : designs the viewer can see. POST { projectId, name }.
export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const projectId = request.nextUrl.searchParams.get('projectId') || undefined;
    const all = await listDesigns({ projectId });
    const allowed = new Map<string, boolean>();
    for (const pid of new Set(all.map((d) => d.project_id))) {
      const p = await findProjectById(pid);
      allowed.set(pid, !!p && (await canAccessProject(viewer.username, p)));
    }
    return NextResponse.json({ designs: all.filter((d) => allowed.get(d.project_id)) });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { projectId?: string; name?: string };
  try {
    const project = await findProjectById(String(body.projectId || ''));
    if (!project || !(await canAccessProject(viewer.username, project))) return NextResponse.json({ error: 'Pick a project you can access.' }, { status: 400 });
    const id = await createDesign({ projectId: project.id, name: String(body.name || ''), userId: viewer.userId });
    await db.ProjectTimelineEvent.create({ project_id: project.id, at: new Date(), by: viewer.username, stage: project.stage, label: `Interior design started: ${String(body.name).trim()}`, remarks: '' } as never);
    return NextResponse.json({ id });
  } catch (error) {
    if (error instanceof ImdError) return NextResponse.json({ error: error.message }, { status: 400 });
    return apiErrorResponse(error);
  }
}
