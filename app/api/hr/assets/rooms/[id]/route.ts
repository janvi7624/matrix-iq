import { NextRequest, NextResponse } from 'next/server';
import { assetErrorResponse, badRequest, forbidden } from '@/lib/assetRoute';
import { auditRoom, notFound, roomRouteContext } from '@/lib/assetRoomRoute';
import { deleteRoom, renameRoom } from '@/lib/assetRoomStore';
import { validateRoomName } from '@/lib/assetRooms';
import { isUuidLike } from '@/lib/assetShared';

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: Params) {
  const ctx = await roomRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  const { id } = await params;
  if (!isUuidLike(id)) return notFound('Room');
  const parsed = validateRoomName(await request.json().catch(() => null));
  if (!parsed.ok) return badRequest(parsed.error);
  try {
    const room = await renameRoom(ctx.org, id, parsed.value, ctx.viewer.userId);
    if (!room) return notFound('Room');
    await auditRoom(request, ctx, { entityType: 'asset_room', entityId: id, action: 'asset_room_rename', newStatus: 'active', remarks: room.name });
    return NextResponse.json(room);
  } catch (error) {
    return assetErrorResponse(error);
  }
}

// Admins only, like every other delete in Asset Management.
export async function DELETE(request: NextRequest, { params }: Params) {
  const ctx = await roomRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  if (!ctx.access.isAdmin) return forbidden('Only an admin can delete a room');
  const { id } = await params;
  if (!isUuidLike(id)) return notFound('Room');
  try {
    const room = await deleteRoom(ctx.org, id, ctx.viewer.userId);
    if (!room) return notFound('Room');
    await auditRoom(request, ctx, { entityType: 'asset_room', entityId: id, action: 'asset_room_delete', newStatus: 'deleted', remarks: room.name });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
