import { NextRequest, NextResponse } from 'next/server';
import { assetRouteContext, forbidden, type AssetRouteContext } from './assetRoute';
import { logAudit } from './auditLogStore';
import { getClientIp } from './requestIp';
import { roomItemName, roomKindLabel, type RoomAssetRecord } from './assetRooms';

/** assetRouteContext for the office routes: also requires that the viewer manages rooms. */
export async function roomRouteContext(request: NextRequest): Promise<AssetRouteContext | NextResponse> {
  const ctx = await assetRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  return ctx.access.canManageRooms ? ctx : forbidden('You do not handle office assets');
}

export function auditRoom(
  request: NextRequest,
  ctx: AssetRouteContext,
  entry: { entityType: 'asset_room' | 'room_asset'; entityId: string; action: string; newStatus: string; remarks: string }
): Promise<void> {
  return logAudit({ by: ctx.viewer.username, role: ctx.viewer.role, previousStatus: '', ip: getClientIp(request), ...entry });
}

/** "4 × Chair (Executive) — Conference Room" */
export function describeRoomAsset(r: RoomAssetRecord): string {
  const kind = roomKindLabel(r.item_type, r.item_kind);
  return `${r.quantity} × ${roomItemName(r)}${kind ? ` (${kind})` : ''} — ${r.room_name}`;
}

export const notFound = (what: string) => NextResponse.json({ error: `${what} not found` }, { status: 404 });

/** Admins and the HR manager change saved rooms and items directly and decide others' requests. */
export const canApproveRoomChanges = (ctx: AssetRouteContext): boolean => ctx.access.isAdmin || ctx.access.canEditMaster;
