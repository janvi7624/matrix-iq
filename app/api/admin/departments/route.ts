import { NextRequest, NextResponse } from 'next/server';
import { createDepartment, listDepartments } from '@/lib/departmentStore';
import { apiErrorResponse } from '@/lib/apiError';
import { requireAdminAreaViewer } from '@/lib/adminRouteViewer';

// Base auth + admin-area gating happens in proxy.ts (matcher: /api/admin/:path*).
export async function GET(request: NextRequest) {
  const viewer = await requireAdminAreaViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  try {
    const departments = await listDepartments();
    return NextResponse.json(departments);
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  const viewer = await requireAdminAreaViewer(request);
  if (viewer instanceof NextResponse) return viewer;

  const body = await request.json().catch(() => null);
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!name) return NextResponse.json({ error: 'Department name is required' }, { status: 400 });

  try {
    const existing = await listDepartments();
    if (existing.some((d) => d.name.toLowerCase() === name.toLowerCase())) {
      return NextResponse.json({ error: 'A department with this name already exists' }, { status: 409 });
    }
    // Reusing a deleted department's name brings that row back, with its old
    // managers. Only an admin decides who manages a department.
    const withoutManagers = viewer.role !== 'admin' && viewer.role !== 'superadmin';
    const department = await createDepartment({ name, description: typeof body?.description === 'string' ? body.description.trim() : '', withoutManagers }, viewer.username);
    return NextResponse.json(department, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
