import { NextRequest, NextResponse } from 'next/server';
import { buildQuotationsCsv } from '@/lib/quotationStore';
import { apiErrorResponse } from '@/lib/apiError';
import { requireAdminAreaViewer } from '@/lib/adminRouteViewer';

// proxy.ts gates the admin area by token; this re-checks the live user and
// limits rows to the viewer's visibility scope.
export async function GET(request: NextRequest) {
  const viewer = await requireAdminAreaViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  try {
    const csv = await buildQuotationsCsv(viewer.username);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="quotations.csv"'
      }
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
