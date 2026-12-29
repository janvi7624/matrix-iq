import { NextRequest, NextResponse } from 'next/server';
import { assetErrorResponse, badRequest } from '@/lib/assetRoute';
import { auditRoom, canApproveRoomChanges, describeRoomAsset, notFound, roomRouteContext } from '@/lib/assetRoomRoute';
import { deleteRoomAsset, findRoomAsset, updateRoomAsset } from '@/lib/assetRoomStore';
import { createRoomChangeRequest } from '@/lib/roomChangeRequestStore';
import { roomItemName, roomKindLabel, validateRoomItem } from '@/lib/assetRooms';
import { isUuidLike } from '@/lib/assetShared';

type Params = { params: Promise<{ id: string }> };
const pending = (message: string) => NextResponse.json({ pending: true, message }, { status: 202 });

// Editing a saved item: admins and the HR manager directly; anyone else files a request.
export async function PATCH(request: NextRequest, { params }: Params) {
  const ctx = await roomRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  const { id } = await params;
  if (!isUuidLike(id)) return notFound('Item');
  const parsed = validateRoomItem(await request.json().catch(() => null));
  if (!parsed.ok) return badRequest(parsed.error);
  try {
    const before = await findRoomAsset(ctx.org, id);
    if (!before) return notFound('Item');
    if (!canApproveRoomChanges(ctx)) {
      const v = parsed.value;
      const kind = roomKindLabel(v.itemType, v.itemKind);
      const after = `${v.quantity} × ${roomItemName({ item_type: v.itemType, other_name: v.otherName })}${kind ? ` (${kind})` : ''}`;
      const summary = `${describeRoomAsset(before)} → ${after}`;
      await createRoomChangeRequest(ctx.org, { kind: 'item_update', roomId: before.room_id, itemId: id, payload: { item: v }, summary }, ctx.viewer.userId);
      await auditRoom(request, ctx, { entityType: 'room_asset', entityId: id, action: 'room_asset_update_requested', newStatus: 'pending', remarks: summary });
      return pending('Sent to admin / HR manager for approval');
    }
    if (!(await updateRoomAsset(ctx.org, id, parsed.value, ctx.viewer.userId))) return notFound('Item');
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

// Deleting a saved item: admins and the HR manager directly; anyone else files a request.
export async function DELETE(request: NextRequest, { params }: Params) {
  const ctx = await roomRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  const { id } = await params;
  if (!isUuidLike(id)) return notFound('Item');
  try {
    const before = await findRoomAsset(ctx.org, id);
    if (!before) return notFound('Item');
    if (!canApproveRoomChanges(ctx)) {
      await createRoomChangeRequest(ctx.org, { kind: 'item_delete', roomId: before.room_id, itemId: id, summary: `Remove ${describeRoomAsset(before)}` }, ctx.viewer.userId);
      await auditRoom(request, ctx, { entityType: 'room_asset', entityId: id, action: 'room_asset_delete_requested', newStatus: 'pending', remarks: describeRoomAsset(before) });
      return pending('Sent to admin / HR manager for approval');
    }
    if (!(await deleteRoomAsset(ctx.org, id, ctx.viewer.userId))) return notFound('Item');
    await auditRoom(request, ctx, { entityType: 'room_asset', entityId: id, action: 'room_asset_delete', newStatus: 'deleted', remarks: describeRoomAsset(before) });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
