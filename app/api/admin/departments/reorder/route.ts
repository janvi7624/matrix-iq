import { NextRequest, NextResponse } from 'next/server';
import { listDepartments, reorderDepartments } from '@/lib/departmentStore';
import { apiErrorResponse } from '@/lib/apiError';
import { requireAdminAreaViewer } from '@/lib/adminRouteViewer';
import { departmentReorderRefusal } from '@/lib/departmentRules';

export async function POST(request: NextRequest) {
  const viewer = await requireAdminAreaViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const body = await request.json().catch(() => null);
  if (!body || !Array.isArray(body.orderedIds)) return NextResponse.json({ error: 'orderedIds array is required' }, { status: 400 });

  try {
    const orderedIds: string[] = body.orderedIds.filter((id: unknown): id is string => typeof id === 'string');
    const refusal = departmentReorderRefusal(viewer, await listDepartments(), orderedIds);
    if (refusal) return NextResponse.json({ error: refusal.error }, { status: refusal.status });
    await reorderDepartments(orderedIds);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
