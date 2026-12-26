import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { db } from '@/lib/db';
import { findProjectById } from '@/lib/projectStore';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';
import { canUseProject } from '@/lib/imd/access';
import { ImdError } from '@/lib/imd/catalogStore';
import { getDesign, getVersion } from '@/lib/imd/designStore';
import { createShareLink, listShareLinks, revokeShareLink } from '@/lib/imd/shareStore';

type Ctx = { params: Promise<{ id: string }> };

async function guard(request: NextRequest, ctx: Ctx) {
  const viewer = await getViewerContext(request);
  if (!viewer) return { res: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  const { id } = await ctx.params;
  const design = await getDesign(id);
  if (!design || !(await canUseProject(viewer, design.project_id))) return { res: NextResponse.json({ error: 'Not found' }, { status: 404 }) };
  return { viewer, design };
}

export async function GET(request: NextRequest, ctx: Ctx) {
  try {
    const g = await guard(request, ctx);
    if (g.res) return g.res;
    return NextResponse.json({ links: await listShareLinks(g.design.id) });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

// POST { versionId?, days?, allowResponse? } → { url } (token shown once).
export async function POST(request: NextRequest, ctx: Ctx) {
  try {
    const g = await guard(request, ctx);
    if (g.res) return g.res;
    if (g.design.status === 'cancelled') return NextResponse.json({ error: 'This design is cancelled.' }, { status: 400 });
    const body = (await request.json().catch(() => ({}))) as { versionId?: string; days?: number; allowResponse?: boolean };
    const version = await getVersion(g.design.id, body.versionId || null);
    if (!version) return NextResponse.json({ error: 'Save a version before sharing.' }, { status: 400 });
    const token = await createShareLink({ designId: g.design.id, versionId: version.id, days: Number(body.days) || 14, allowResponse: body.allowResponse !== false, userId: g.viewer.userId });
    const url = `${request.nextUrl.origin}/share/design/${token}`;
    const project = await findProjectById(g.design.project_id);
    await db.ProjectTimelineEvent.create({
      project_id: g.design.project_id, at: new Date(), by: g.viewer.username, stage: project?.stage,
      label: `Interior design "${g.design.name}" v${version.version_no} shared with the client`, remarks: ''
    } as never);
    await logAudit({ by: g.viewer.username, role: g.viewer.role, entityType: 'imd_design', entityId: g.design.id, action: `Share link created for v${version.version_no}`, previousStatus: g.design.status, newStatus: 'shared', ip: getClientIp(request) });
    return NextResponse.json({ url });
  } catch (error) {
    if (error instanceof ImdError) return NextResponse.json({ error: error.message }, { status: 400 });
    return apiErrorResponse(error);
  }
}

// DELETE ?linkId= — revoke.
export async function DELETE(request: NextRequest, ctx: Ctx) {
  try {
    const g = await guard(request, ctx);
    if (g.res) return g.res;
    if (!(await revokeShareLink(g.design.id, request.nextUrl.searchParams.get('linkId') || ''))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    await logAudit({ by: g.viewer.username, role: g.viewer.role, entityType: 'imd_design', entityId: g.design.id, action: 'Share link revoked', previousStatus: '', newStatus: '', ip: getClientIp(request) });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
