import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { canUseProject } from '@/lib/imd/access';
import { ImdError } from '@/lib/imd/catalogStore';
import { getDesign } from '@/lib/imd/designStore';
import { MAX_DRAWING_BYTES, addDrawing, getDrawing, getDrawingSource } from '@/lib/imd/drawingStore';

type Ctx = { params: Promise<{ id: string }> };

async function load(request: NextRequest, ctx: Ctx) {
  const viewer = await getViewerContext(request);
  if (!viewer) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  const { id } = await ctx.params;
  const design = await getDesign(id);
  if (!design || !(await canUseProject(viewer, design.project_id))) return { error: NextResponse.json({ error: 'Not found' }, { status: 404 }) };
  return { viewer, design };
}

// GET: the design's drawing and the edits made on it; ?file=1 the DXF itself, gzipped.
export async function GET(request: NextRequest, ctx: Ctx) {
  try {
    const r = await load(request, ctx);
    if (r.error) return r.error;
    if (!request.nextUrl.searchParams.has('file')) return NextResponse.json({ drawing: await getDrawing(r.design.id) });
    const file = await getDrawingSource(r.design.id);
    if (!file) return NextResponse.json({ error: 'This design has no drawing.' }, { status: 404 });
    return new NextResponse(new Uint8Array(file), {
      headers: { 'Content-Type': 'application/gzip', 'Content-Disposition': 'attachment; filename="floor-plan.dxf.gz"', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store, no-transform' }
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

// POST ?name=: a gzipped DXF. It becomes the design's drawing when the design is saved with it.
export async function POST(request: NextRequest, ctx: Ctx) {
  try {
    const r = await load(request, ctx);
    if (r.error) return r.error;
    if (Number(request.headers.get('content-length')) > MAX_DRAWING_BYTES) return NextResponse.json({ error: 'This drawing is too large to save with the design.' }, { status: 413 });
    const id = await addDrawing(r.design.id, request.nextUrl.searchParams.get('name') || '', Buffer.from(await request.arrayBuffer()), r.viewer.userId);
    return NextResponse.json({ id });
  } catch (error) {
    if (error instanceof ImdError) return NextResponse.json({ error: error.message }, { status: 400 });
    return apiErrorResponse(error);
  }
}
