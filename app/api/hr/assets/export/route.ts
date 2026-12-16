import { NextRequest, NextResponse } from 'next/server';
import { assetRouteContext, assetErrorResponse, forbidden, parseRecordFilters } from '@/lib/assetRoute';
import { listEmployeeAssets } from '@/lib/assetStore';
import { ASSET_STATUS_LABEL, formatAssetDate } from '@/lib/assetShared';
import { buildAssetReportXlsx } from '@/lib/assetReportXlsx';
import { safeCurrentOrgBranding } from '@/lib/safeOrgBranding';

// Excel download of the Asset Report — same filters, same rows as the screen.
export async function GET(request: NextRequest) {
  const ctx = await assetRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  if (!ctx.access.fullAccess) return forbidden('Only an admin or the HR Manager can export the Asset Report');
  const filters = parseRecordFilters(request.nextUrl.searchParams);
  try {
    const rows = await listEmployeeAssets(ctx.org, ctx.access.scope, filters);
    const described = [
      filters.employeeId && rows[0] ? `Employee: ${rows[0].employee_name}` : '',
      filters.department ? `Department: ${filters.department}` : '',
      filters.assetDepartment ? `Assets dept.: ${filters.assetDepartment}` : '',
      filters.status ? `Status: ${filters.status === 'current' ? 'Issued' : ASSET_STATUS_LABEL[filters.status]}` : '',
      filters.from || filters.to ? `Issued ${formatAssetDate(filters.from) || '…'} to ${formatAssetDate(filters.to) || '…'}` : ''
    ].filter(Boolean);
    const buffer = await buildAssetReportXlsx(rows, { filters: described.join(' · ') || 'All assets', branding: await safeCurrentOrgBranding() });
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="assets-report-${new Date().toISOString().slice(0, 10)}.xlsx"`
      }
    });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
