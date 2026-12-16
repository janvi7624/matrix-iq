import { NextRequest, NextResponse } from 'next/server';
import { assetRouteContext, assetErrorResponse } from '@/lib/assetRoute';
import { listAssetEmployees } from '@/lib/assetStore';

// The Employee ID dropdown: every active employee, with the details the form
// fills in automatically (name, designation, department, location). Handlers
// are limited by asset department, not by employee, so everyone is listed.
export async function GET(request: NextRequest) {
  const ctx = await assetRouteContext(request);
  if (ctx instanceof NextResponse) return ctx;
  try {
    return NextResponse.json(await listAssetEmployees(ctx.org));
  } catch (error) {
    return assetErrorResponse(error);
  }
}
