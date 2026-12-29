import { NextRequest, NextResponse } from 'next/server';
import { assetErrorResponse, badRequest } from '@/lib/assetRoute';
import { auditRoom, canApproveRoomChanges, notFound, roomRouteContext } from '@/lib/assetRoomRoute';
import { countRoomItems, deleteRoom, renameRoom } from '@/lib/assetRoomStore';
import { createRoomChangeRequest } from '@/lib/roomChangeRequestStore';
import { validateRoomName } from '@/lib/assetRooms';
import { isUuidLike } from '@/lib/assetShared';
import { select } from '@/lib/assetStore';

type Params = { params: Promise<{ id: string }> };

const roomName = async (org: string, id: string) =>
  (await select<{ name: string }>('SELECT name FROM asset_rooms WHERE organization_id = :org AND id = :id AND deleted_at IS NULL', { org, id }))[0]?.name ?? null;

// Renaming a saved room: admins and the HR manager directly; anyone else files a request.
export async function PATCH(request: NextRequest, { params }: Params) {
  const ctx = await roomRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  const { id } = await params;
  if (!isUuidLike(id)) return notFound('Room');
  const parsed = validateRoomName(await request.json().catch(() => null));
  if (!parsed.ok) return badRequest(parsed.error);
  try {
    if (!canApproveRoomChanges(ctx)) {
      const current = await roomName(ctx.org, id);
      if (!current) return notFound('Room');
      await createRoomChangeRequest(ctx.org, { kind: 'room_rename', roomId: id, payload: { name: parsed.value }, summary: `Rename "${current}" → "${parsed.value}"` }, ctx.viewer.userId);
      await auditRoom(request, ctx, { entityType: 'asset_room', entityId: id, action: 'asset_room_rename_requested', newStatus: 'pending', remarks: `${current} → ${parsed.value}` });
      return NextResponse.json({ pending: true, message: 'Sent to admin / HR manager for approval' }, { status: 202 });
    }
    const room = await renameRoom(ctx.org, id, parsed.value, ctx.viewer.userId);
    if (!room) return notFound('Room');
    await auditRoom(request, ctx, { entityType: 'asset_room', entityId: id, action: 'asset_room_rename', newStatus: 'active', remarks: room.name });
    return NextResponse.json(room);
  } catch (error) {
    return assetErrorResponse(error);
  }
}

// Deleting a room: an empty one by anyone who manages rooms; one with items
// by an admin / HR manager (items go with it), otherwise as a request.
export async function DELETE(request: NextRequest, { params }: Params) {
  const ctx = await roomRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  const { id } = await params;
  if (!isUuidLike(id)) return notFound('Room');
  try {
    const name = await roomName(ctx.org, id);
    if (!name) return notFound('Room');
    const items = await countRoomItems(ctx.org, id);
    if (items && !canApproveRoomChanges(ctx)) {
      await createRoomChangeRequest(ctx.org, { kind: 'room_delete', roomId: id, summary: `Delete "${name}" with ${items} item${items === 1 ? '' : 's'}` }, ctx.viewer.userId);
      await auditRoom(request, ctx, { entityType: 'asset_room', entityId: id, action: 'asset_room_delete_requested', newStatus: 'pending', remarks: name });
      return NextResponse.json({ pending: true, message: 'Room has items — sent to admin / HR manager for approval' }, { status: 202 });
    }
    const room = await deleteRoom(ctx.org, id, ctx.viewer.userId, items > 0);
    if (!room) return notFound('Room');
    await auditRoom(request, ctx, { entityType: 'asset_room', entityId: id, action: 'asset_room_delete', newStatus: 'deleted', remarks: items ? `${room.name} (with ${items} items)` : room.name });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
