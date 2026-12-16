import { NextRequest, NextResponse } from 'next/server';
import { assetRouteContext, assetErrorResponse, badRequest, forbidden } from '@/lib/assetRoute';
import { createAssetMaster, listAssetMaster } from '@/lib/assetStore';
import { validateAssetMasterInput } from '@/lib/assetShared';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';

// Asset Master — the asset names the assign form offers. A handler reads only
// their own asset departments; ?all=1 (editors) includes switched-off names.
export async function GET(request: NextRequest) {
  const ctx = await assetRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  const includeInactive = ctx.access.canEditMaster && request.nextUrl.searchParams.get('all') === '1';
  try {
    return NextResponse.json(await listAssetMaster(ctx.org, includeInactive, ctx.access.scope));
  } catch (error) {
    return assetErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  const ctx = await assetRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  if (!ctx.access.canEditMaster) return forbidden('Only an admin or the HR Manager can change the Asset Master');
  const parsed = validateAssetMasterInput(await request.json().catch(() => null));
  if (!parsed.ok) return badRequest(parsed.error);
  try {
    const item = await createAssetMaster(ctx.org, parsed.value, ctx.viewer.userId);
    await logAudit({
      by: ctx.viewer.username, role: ctx.viewer.role, entityType: 'asset_master', entityId: item.id,
      action: 'asset_master_add', previousStatus: '', newStatus: 'active',
      remarks: `${item.department} — ${item.description}`, ip: getClientIp(request)
    });
    return NextResponse.json(item, { status: 201 });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
