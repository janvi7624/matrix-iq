import { NextRequest, NextResponse } from 'next/server';
import { assetRouteContext, assetErrorResponse, badRequest } from '@/lib/assetRoute';
import { findEmployeeAsset, replaceEmployeeAsset } from '@/lib/assetStore';
import { validateAssetItem } from '@/lib/assetShared';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';

// Replacement / re-issue: closes the old record (kept as history) and creates
// a new one for the same employee. See replaceEmployeeAsset.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await assetRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  const { id } = await params;
  const parsed = validateAssetItem(await request.json().catch(() => null), 'Replacement');
  if (!parsed.ok) return badRequest(parsed.error);
  try {
    const existing = await findEmployeeAsset(ctx.org, id, ctx.access.scope);
    if (!existing) return NextResponse.json({ error: 'Asset record not found' }, { status: 404 });
    const newId = await replaceEmployeeAsset(ctx.org, id, parsed.value, ctx.viewer.userId, ctx.access.scope);
    await logAudit({
      by: ctx.viewer.username, role: ctx.viewer.role, entityType: 'employee_asset', entityId: id,
      action: 'asset_replace', previousStatus: existing.status, newStatus: 'replaced',
      remarks: `${existing.asset_description} — ${existing.employee_name}; new record ${newId}`, ip: getClientIp(request)
    });
    return NextResponse.json({ id: newId }, { status: 201 });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
