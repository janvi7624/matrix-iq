import { NextRequest, NextResponse } from 'next/server';
import { assetErrorResponse, badRequest, forbidden } from '@/lib/assetRoute';
import { auditRoom, describeRoomAsset, notFound, roomRouteContext } from '@/lib/assetRoomRoute';
import { deleteRoomAsset, findRoomAsset, updateRoomAsset } from '@/lib/assetRoomStore';
import { validateRoomItem } from '@/lib/assetRooms';
import { isUuidLike } from '@/lib/assetShared';

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: Params) {
  const ctx = await roomRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  const { id } = await params;
  if (!isUuidLike(id)) return notFound('Item');
  const parsed = validateRoomItem(await request.json().catch(() => null));
  if (!parsed.ok) return badRequest(parsed.error);
  try {
    const before = await findRoomAsset(ctx.org, id);
    if (!before || !(await updateRoomAsset(ctx.org, id, parsed.value, ctx.viewer.userId))) return notFound('Item');
    const after = await findRoomAsset(ctx.org, id);
    await auditRoom(request, ctx, {
      entityType: 'room_asset', entityId: id, action: 'room_asset_update', newStatus: 'assigned',
      remarks: `${describeRoomAsset(before)} → ${after ? describeRoomAsset(after) : ''}`
    });
    return NextResponse.json(after);
  } catch (error) {
    return assetErrorResponse(error);
  }
}

// Admins only, like every other delete in Asset Management.
export async function DELETE(request: NextRequest, { params }: Params) {
  const ctx = await roomRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  if (!ctx.access.isAdmin) return forbidden('Only an admin can delete an office asset');
  const { id } = await params;
  if (!isUuidLike(id)) return notFound('Item');
  try {
    const before = await findRoomAsset(ctx.org, id);
    if (!before || !(await deleteRoomAsset(ctx.org, id, ctx.viewer.userId))) return notFound('Item');
    await auditRoom(request, ctx, { entityType: 'room_asset', entityId: id, action: 'room_asset_delete', newStatus: 'deleted', remarks: describeRoomAsset(before) });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
