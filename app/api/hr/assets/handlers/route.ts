import { NextRequest, NextResponse } from 'next/server';
import { assetRouteContext, assetErrorResponse, badRequest, forbidden } from '@/lib/assetRoute';
import { listAssetDepartments, listAssetHandlers, saveAssetHandler } from '@/lib/assetStore';
import { validateHandlerInput } from '@/lib/assetShared';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';

// Who may handle assets, and which asset departments each handles — admins
// only. Also returns the asset departments to choose from (from Asset Master).
export async function GET(request: NextRequest) {
  const ctx = await assetRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  if (!ctx.access.isAdmin) return forbidden();
  try {
    const [handlers, assetDepartments] = await Promise.all([listAssetHandlers(ctx.org), listAssetDepartments(ctx.org)]);
    return NextResponse.json({ handlers, assetDepartments });
  } catch (error) {
    return assetErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  const ctx = await assetRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  if (!ctx.access.isAdmin) return forbidden('Only an admin can choose asset handlers');
  const parsed = validateHandlerInput(await request.json().catch(() => null));
  if (!parsed.ok) return badRequest(parsed.error);
  try {
    await saveAssetHandler(ctx.org, parsed.value, ctx.viewer.userId);
    await logAudit({
      by: ctx.viewer.username, role: ctx.viewer.role, entityType: 'asset_handler', entityId: parsed.value.userId,
      action: 'asset_handler_add', previousStatus: '', newStatus: parsed.value.assetDepartments.join(', '), ip: getClientIp(request)
    });
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
