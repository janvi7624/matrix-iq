import { NextRequest, NextResponse } from 'next/server';
import { duplicateProduct } from '@/lib/productStore';
import { apiErrorResponse } from '@/lib/apiError';
import { requireAdminAreaViewer } from '@/lib/adminRouteViewer';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireAdminAreaViewer(request);
  if (viewer instanceof NextResponse) return viewer;

  try {
    const { id } = await params;
    const copy = await duplicateProduct(id, viewer.username);
    if (!copy) return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    return NextResponse.json(copy, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
