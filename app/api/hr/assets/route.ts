import { NextRequest, NextResponse } from 'next/server';
import { assetRouteContext, assetErrorResponse, badRequest, parseRecordFilters } from '@/lib/assetRoute';
import { createEmployeeAssets, findAssetEmployee, listEmployeeAssets } from '@/lib/assetStore';
import { validateAssignInput } from '@/lib/assetShared';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';

// Employee asset records — for a handler, only the entries they added (in the asset departments they handle).
export async function GET(request: NextRequest) {
  const ctx = await assetRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  try {
    return NextResponse.json(await listEmployeeAssets(ctx.org, ctx.access.scope, parseRecordFilters(request.nextUrl.searchParams)));
  } catch (error) {
    return assetErrorResponse(error);
  }
}

// Assign one or more assets to one employee.
export async function POST(request: NextRequest) {
  const ctx = await assetRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  const parsed = validateAssignInput(await request.json().catch(() => null));
  if (!parsed.ok) return badRequest(parsed.error);
  try {
    const employee = await findAssetEmployee(ctx.org, parsed.value.employeeId);
    if (!employee) return badRequest('That employee is not active in this organization');
    const ids = await createEmployeeAssets(ctx.org, employee.id, parsed.value.items, ctx.viewer.userId, ctx.access.scope);
    await logAudit({
      by: ctx.viewer.username, role: ctx.viewer.role, entityType: 'employee_asset', entityId: ids[0],
      action: 'asset_issue', previousStatus: '', newStatus: 'issued',
      remarks: `${ids.length} asset(s) issued to ${employee.name}`, ip: getClientIp(request)
    });
    return NextResponse.json({ ids }, { status: 201 });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
