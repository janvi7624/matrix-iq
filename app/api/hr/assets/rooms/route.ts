import { NextRequest, NextResponse } from 'next/server';
import { assetErrorResponse, badRequest } from '@/lib/assetRoute';
import { auditRoom, roomRouteContext } from '@/lib/assetRoomRoute';
import { createRoom, listRoomAssets } from '@/lib/assetRoomStore';
import { validateRoomName } from '@/lib/assetRooms';

// The office rooms and everything assigned to them.
export async function GET(request: NextRequest) {
  const ctx = await roomRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  try {
    return NextResponse.json(await listRoomAssets(ctx.org));
  } catch (error) {
    return assetErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  const ctx = await roomRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  const parsed = validateRoomName(await request.json().catch(() => null));
  if (!parsed.ok) return badRequest(parsed.error);
  try {
    const room = await createRoom(ctx.org, parsed.value, ctx.viewer.userId);
    await auditRoom(request, ctx, { entityType: 'asset_room', entityId: room.id, action: 'asset_room_add', newStatus: 'active', remarks: room.name });
    return NextResponse.json(room, { status: 201 });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
