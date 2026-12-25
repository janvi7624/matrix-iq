import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { canUseProject } from '@/lib/imd/access';
import { ImdError } from '@/lib/imd/catalogStore';
import { deleteDesign, getDesign, listVersions, priceStoredDesign, saveWorkspace, setDesignStatus } from '@/lib/imd/designStore';

type Ctx = { params: Promise<{ id: string }> };

async function load(request: NextRequest, ctx: Ctx) {
  const viewer = await getViewerContext(request);
  if (!viewer) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  const { id } = await ctx.params;
  const design = await getDesign(id);
  if (!design || !(await canUseProject(viewer, design.project_id))) return { error: NextResponse.json({ error: 'Not found' }, { status: 404 }) };
  return { viewer, design };
}

export async function GET(request: NextRequest, ctx: Ctx) {
  try {
    const r = await load(request, ctx);
    if (r.error) return r.error;
    const [boq, versions] = await Promise.all([priceStoredDesign(r.design), listVersions(r.design.id)]);
    return NextResponse.json({ design: r.design, boq, versions });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

// PUT: whole workspace (rooms, items, settings). Returns the server-priced BOQ.
export async function PUT(request: NextRequest, ctx: Ctx) {
  try {
    const r = await load(request, ctx);
    if (r.error) return r.error;
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    await saveWorkspace(r.design.id, body);
    const design = (await getDesign(r.design.id))!;
    return NextResponse.json({ design, boq: await priceStoredDesign(design) });
  } catch (error) {
    if (error instanceof ImdError) return NextResponse.json({ error: error.message }, { status: 400 });
    return apiErrorResponse(error);
  }
}

// PATCH { status: 'cancelled' | 'draft' }
export async function PATCH(request: NextRequest, ctx: Ctx) {
  try {
    const r = await load(request, ctx);
    if (r.error) return r.error;
    const { status } = (await request.json().catch(() => ({}))) as { status?: string };
    if (status !== 'cancelled' && status !== 'draft') return NextResponse.json({ error: 'Unsupported status change.' }, { status: 400 });
    await setDesignStatus(r.design.id, status);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest, ctx: Ctx) {
  try {
    const r = await load(request, ctx);
    if (r.error) return r.error;
    if (r.design.current_version > 0) return NextResponse.json({ error: 'This design has saved versions. Cancel it instead of deleting.' }, { status: 400 });
    await deleteDesign(r.design.id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
