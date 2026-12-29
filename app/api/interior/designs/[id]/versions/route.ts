import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { db } from '@/lib/db';
import { findProjectById } from '@/lib/projectStore';
import { canUseProject } from '@/lib/imd/access';
import { ImdError } from '@/lib/imd/catalogStore';
import { createVersion, getDesign, getVersion } from '@/lib/imd/designStore';

// POST { label, levels? } — freeze the saved design + its server-priced BOQ;
// levels: true also freezes the Good / Better / Best comparison.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  try {
    const design = await getDesign(id);
    if (!design || !(await canUseProject(viewer, design.project_id))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const { label, levels } = (await request.json().catch(() => ({}))) as { label?: string; levels?: boolean };
    const version = await createVersion(id, String(label || ''), viewer.userId, levels === true);
    const project = await findProjectById(design.project_id);
    await db.ProjectTimelineEvent.create({
      project_id: design.project_id, at: new Date(), by: viewer.username, stage: project?.stage,
      label: `Interior design "${design.name}" — ${version.label} saved`,
      remarks: `Total ₹${version.totals.grand_total.toLocaleString('en-IN')}`
    } as never);
    return NextResponse.json({ version });
  } catch (error) {
    if (error instanceof ImdError) return NextResponse.json({ error: error.message }, { status: 400 });
    return apiErrorResponse(error);
  }
}

// GET ?versionId= — one frozen version with its BOQ (latest when omitted), for the presentation PDF.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  try {
    const design = await getDesign(id);
    if (!design || !(await canUseProject(viewer, design.project_id))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const version = await getVersion(id, request.nextUrl.searchParams.get('versionId'));
    if (!version) return NextResponse.json({ error: 'No saved version.' }, { status: 404 });
    return NextResponse.json({ version, design: { name: design.name, project_name: design.project_name, client_name: design.client_name, rooms: design.rooms.map((r) => ({ name: r.name, length_mm: r.length_mm, width_mm: r.width_mm, height_mm: r.height_mm, notes: r.notes })) } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
