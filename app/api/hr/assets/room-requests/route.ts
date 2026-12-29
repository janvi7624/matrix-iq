import { NextRequest, NextResponse } from 'next/server';
import { assetErrorResponse } from '@/lib/assetRoute';
import { canApproveRoomChanges, roomRouteContext } from '@/lib/assetRoomRoute';
import { listRoomChangeRequests } from '@/lib/roomChangeRequestStore';

// Office change requests: pending first, then the latest decided ones.
export async function GET(request: NextRequest) {
  const ctx = await roomRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  try {
    return NextResponse.json({ requests: await listRoomChangeRequests(ctx.org), canDecide: canApproveRoomChanges(ctx), me: ctx.viewer.userId });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
