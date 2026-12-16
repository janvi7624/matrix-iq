import { NextRequest, NextResponse } from 'next/server';
import { assetRouteContext, assetErrorResponse, badRequest, forbidden } from '@/lib/assetRoute';
import { deleteAssetMaster, updateAssetMaster } from '@/lib/assetStore';
import { isUuidLike, validateAssetMasterInput } from '@/lib/assetShared';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';

type Params = { params: Promise<{ id: string }> };

// Rename an asset, or switch it off (hidden from the assign dropdown, kept on old records).
export async function PATCH(request: NextRequest, { params }: Params) {
  const ctx = await assetRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  if (!ctx.access.canEditMaster) return forbidden('Only an admin or the HR Manager can change the Asset Master');
  const { id } = await params;
  if (!isUuidLike(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  let patch: { department?: string; description?: string; is_active?: boolean } = {};
  if (body && ('department' in body || 'description' in body)) {
    const parsed = validateAssetMasterInput(body);
    if (!parsed.ok) return badRequest(parsed.error);
    patch = { ...parsed.value };
  }
  if (body && typeof body.is_active === 'boolean') patch.is_active = body.is_active;
  if (!Object.keys(patch).length) return badRequest('Nothing to change');
  try {
    const item = await updateAssetMaster(ctx.org, id, patch);
    if (!item) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    await logAudit({
      by: ctx.viewer.username, role: ctx.viewer.role, entityType: 'asset_master', entityId: id,
      action: 'asset_master_edit', previousStatus: '', newStatus: item.is_active ? 'active' : 'inactive',
      remarks: `${item.department} — ${item.description}`, ip: getClientIp(request)
    });
    return NextResponse.json(item);
  } catch (error) {
    return assetErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest, { params }: Params) {
  const ctx = await assetRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  if (!ctx.access.canEditMaster) return forbidden('Only an admin or the HR Manager can change the Asset Master');
  const { id } = await params;
  if (!isUuidLike(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    if (!(await deleteAssetMaster(ctx.org, id))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    await logAudit({
      by: ctx.viewer.username, role: ctx.viewer.role, entityType: 'asset_master', entityId: id,
      action: 'asset_master_delete', previousStatus: 'active', newStatus: 'deleted', ip: getClientIp(request)
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
