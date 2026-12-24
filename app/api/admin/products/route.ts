import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/auth';
import { assignProductManager, createProduct, listProducts, ProductInput } from '@/lib/productStore';
import { isUuid } from '@/lib/db';
import { apiErrorResponse } from '@/lib/apiError';
import { getListParam } from '@/lib/listParam';
import { ProductStatus } from '@/lib/types';

// Base auth + admin/superadmin/manager gating happens in proxy.ts (matcher: /api/admin/:path*).
export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    const products = await listProducts({
      q: params.get('q') || undefined,
      // Repeated keys from the multi-select filters (?category=a&category=b);
      // a single legacy value still works.
      category: getListParam(params, 'category'),
      brand: params.get('brand') || undefined,
      status: getListParam(params, 'status').filter((s): s is ProductStatus => s === 'active' || s === 'inactive')
    });
    return NextResponse.json(products);
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  if (!body || typeof body.name !== 'string' || !body.name.trim()) {
    return NextResponse.json({ error: 'Product name is required' }, { status: 400 });
  }

  try {
    const input: ProductInput = {
      name: body.name.trim(),
      sku: typeof body.sku === 'string' ? body.sku.trim() : '',
      category: typeof body.category === 'string' ? body.category.trim() : '',
      brand: typeof body.brand === 'string' ? body.brand.trim() : '',
      description: typeof body.description === 'string' ? body.description.trim() : '',
      unit: typeof body.unit === 'string' && body.unit.trim() ? body.unit.trim() : 'Nos',
      defaultQty: Number(body.defaultQty) || 1,
      basePrice: Number(body.basePrice) || 0,
      sellingPrice: Number(body.sellingPrice) || 0,
      taxPercent: Number(body.taxPercent) || 0,
      hsnSac: typeof body.hsnSac === 'string' ? body.hsnSac.trim() : '',
      discountPercent: Number(body.discountPercent) || 0,
      imageUrl: typeof body.imageUrl === 'string' ? body.imageUrl.trim() : '',
      status: body.status === 'inactive' ? 'inactive' : 'active',
      type: body.type === 'custom' || body.type === 'project_based' ? body.type : 'standard',
      // Which department the product belongs to. Not validated against this
      // organization's departments here — the tenant scope on Department
      // means a foreign id simply resolves to no department on read, and
      // createProduct drops anything that is not a uuid.
      departmentId: typeof body.departmentId === 'string' ? body.departmentId : null
    };
    let product = await createProduct(input, session.username);
    // Optional explicit manager at creation time — "+ Add Product" lets the
    // creator hand it straight to a different Product Manager instead of
    // defaulting to themselves.
    if (typeof body.managerId === 'string' && isUuid(body.managerId)) {
      product = (await assignProductManager(product.id, body.managerId)) ?? product;
    }
    return NextResponse.json(product, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
