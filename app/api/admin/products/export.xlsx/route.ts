import { NextRequest, NextResponse } from 'next/server';
import { listProducts } from '@/lib/productStore';
import { buildProductsXlsxBuffer } from '@/lib/productXlsx';
import { apiErrorResponse } from '@/lib/apiError';
import { requireAdminAreaViewer } from '@/lib/adminRouteViewer';
import { safeCurrentOrgBranding } from '@/lib/safeOrgBranding';

export async function GET(request: NextRequest) {
  const viewer = await requireAdminAreaViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  try {
    const buffer = await buildProductsXlsxBuffer(await listProducts(), await safeCurrentOrgBranding());
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="products.xlsx"'
      }
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
