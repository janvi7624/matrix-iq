import { NextRequest, NextResponse } from 'next/server';
import { assetRouteContext, assetErrorResponse, badRequest, forbidden } from '@/lib/assetRoute';
import { deleteEmployeeAsset, findEmployeeAsset, updateEmployeeAsset } from '@/lib/assetStore';
import { validateAssetItem } from '@/lib/assetShared';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';

type Params = { params: Promise<{ id: string }> };

// Correct a record's details or record its handover date (the asset came back).
export async function PATCH(request: NextRequest, { params }: Params) {
  const ctx = await assetRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  const { id } = await params;
  const parsed = validateAssetItem(await request.json().catch(() => null));
  if (!parsed.ok) return badRequest(parsed.error);
  try {
    const existing = await findEmployeeAsset(ctx.org, id, ctx.access.scope);
    if (!existing) return NextResponse.json({ error: 'Asset record not found' }, { status: 404 });
    await updateEmployeeAsset(ctx.org, id, parsed.value, ctx.viewer.userId, ctx.access.scope);
    const updated = await findEmployeeAsset(ctx.org, id, ctx.access.scope);
    await logAudit({
      by: ctx.viewer.username, role: ctx.viewer.role, entityType: 'employee_asset', entityId: id,
      action: 'asset_update', previousStatus: existing.status, newStatus: updated?.status ?? existing.status,
      remarks: `${existing.asset_description} — ${existing.employee_name}`, ip: getClientIp(request)
    });
    return NextResponse.json(updated);
  } catch (error) {
    return assetErrorResponse(error);
  }
}

// Remove a record entered by mistake — admins only. History of real
// replacements is kept by the replace action, never by deleting.
export async function DELETE(request: NextRequest, { params }: Params) {
  const ctx = await assetRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  if (!ctx.access.isAdmin) return forbidden('Only an admin can delete an asset record');
  const { id } = await params;
  try {
    const existing = await findEmployeeAsset(ctx.org, id, ctx.access.scope);
    if (!existing || !(await deleteEmployeeAsset(ctx.org, id, ctx.viewer.userId))) {
      return NextResponse.json({ error: 'Asset record not found' }, { status: 404 });
    }
    await logAudit({
      by: ctx.viewer.username, role: ctx.viewer.role, entityType: 'employee_asset', entityId: id,
      action: 'asset_delete', previousStatus: existing.status, newStatus: 'deleted',
      remarks: `${existing.asset_description} — ${existing.employee_name}`, ip: getClientIp(request)
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
