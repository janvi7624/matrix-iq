import { NextRequest, NextResponse } from 'next/server';
import { assetRouteContext, assetErrorResponse, badRequest, forbidden } from '@/lib/assetRoute';
import { deleteAssetHandler, saveAssetHandler } from '@/lib/assetStore';
import { isUuidLike, validateHandlerInput } from '@/lib/assetShared';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: Params) {
  const ctx = await assetRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  if (!ctx.access.isAdmin) return forbidden('Only an admin can choose asset handlers');
  const { id } = await params;
  if (!isUuidLike(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const parsed = validateHandlerInput(await request.json().catch(() => null));
  if (!parsed.ok) return badRequest(parsed.error);
  try {
    await saveAssetHandler(ctx.org, parsed.value, ctx.viewer.userId, id);
    await logAudit({
      by: ctx.viewer.username, role: ctx.viewer.role, entityType: 'asset_handler', entityId: id,
      action: 'asset_handler_edit', previousStatus: '', newStatus: parsed.value.assetDepartments.join(', '), ip: getClientIp(request)
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return assetErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest, { params }: Params) {
  const ctx = await assetRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  if (!ctx.access.isAdmin) return forbidden('Only an admin can choose asset handlers');
  const { id } = await params;
  if (!isUuidLike(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    if (!(await deleteAssetHandler(ctx.org, id))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    await logAudit({
      by: ctx.viewer.username, role: ctx.viewer.role, entityType: 'asset_handler', entityId: id,
      action: 'asset_handler_remove', previousStatus: '', newStatus: 'removed', ip: getClientIp(request)
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
