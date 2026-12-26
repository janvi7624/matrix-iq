import { NextRequest, NextResponse } from 'next/server';
import { searchQuotations } from '@/lib/quotationStore';
import { buildQuotationsXlsxBuffer } from '@/lib/quotationXlsx';
import { apiErrorResponse } from '@/lib/apiError';
import { requireAdminAreaViewer } from '@/lib/adminRouteViewer';
import { safeCurrentOrgBranding } from '@/lib/safeOrgBranding';

// proxy.ts gates the admin area by token; this re-checks the live user and
// limits rows to the viewer's visibility scope.
export async function GET(request: NextRequest) {
  const viewer = await requireAdminAreaViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  try {
    const buffer = await buildQuotationsXlsxBuffer(await searchQuotations(undefined, viewer.username), await safeCurrentOrgBranding());
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="quotations.xlsx"'
      }
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
