import { NextRequest, NextResponse } from 'next/server';
import { assetErrorResponse, badRequest, forbidden } from '@/lib/assetRoute';
import { auditRoom, canApproveRoomChanges, notFound, roomRouteContext } from '@/lib/assetRoomRoute';
import { decideRoomChangeRequest } from '@/lib/roomChangeRequestStore';
import { isUuidLike } from '@/lib/assetShared';

type Params = { params: Promise<{ id: string }> };

// Approve (applies the change) or reject — admins and the HR manager only.
export async function POST(request: NextRequest, { params }: Params) {
  const ctx = await roomRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  if (!canApproveRoomChanges(ctx)) return forbidden('Only an admin or the HR manager can decide office changes');
  const { id } = await params;
  if (!isUuidLike(id)) return notFound('Request');
  const body = (await request.json().catch(() => null)) as { decision?: string; remark?: string } | null;
  const decision = body?.decision === 'approved' || body?.decision === 'rejected' ? body.decision : null;
  if (!decision) return badRequest('Choose approve or reject');
  const remark = typeof body?.remark === 'string' ? body.remark.trim() : '';
  if (decision === 'rejected' && !remark) return badRequest('Add a reason for rejecting');
  try {
    const done = await decideRoomChangeRequest(ctx.org, id, decision, remark, ctx.viewer.userId);
    if (!done) return notFound('Request');
    await auditRoom(request, ctx, {
      entityType: done.item_id ? 'room_asset' : 'asset_room', entityId: done.item_id ?? done.room_id,
      action: `room_change_${decision}`, newStatus: decision, remarks: done.summary + (remark ? ` — ${remark}` : '')
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
