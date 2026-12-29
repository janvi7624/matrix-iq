import { NextRequest, NextResponse } from 'next/server';
import { assetErrorResponse, badRequest } from '@/lib/assetRoute';
import { auditRoom, roomRouteContext } from '@/lib/assetRoomRoute';
import { assignRoomItems } from '@/lib/assetRoomStore';
import { validateRoomAssignInput } from '@/lib/assetRooms';

// Assign one or more items to a room.
export async function POST(request: NextRequest) {
  const ctx = await roomRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  const parsed = validateRoomAssignInput(await request.json().catch(() => null));
  if (!parsed.ok) return badRequest(parsed.error);
  try {
    const { room, ids } = await assignRoomItems(ctx.org, parsed.value.roomId, parsed.value.items, ctx.viewer.userId);
    const total = parsed.value.items.reduce((n, i) => n + i.quantity, 0);
    await auditRoom(request, ctx, { entityType: 'room_asset', entityId: ids[0], action: 'room_asset_assign', newStatus: 'assigned', remarks: `${total} item(s) assigned to ${room.name}` });
    return NextResponse.json({ ids }, { status: 201 });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
