import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/apiError';
import { canManageTrash } from '@/lib/trashRules';
import { listTrashTypes } from '@/lib/trashStore';
import { requireAdminAreaViewer } from '@/lib/adminRouteViewer';

// Trash / Deleted records — the type picker: every allow-listed type and how
// many soft-deleted rows it holds. proxy.ts's blanket /api/admin gate also
// lets 'manager' through, so this is tightened to Admin / Super Admin here,
// the same way app/api/admin/audit-log does it.
export async function GET(request: NextRequest) {
  const viewer = await requireAdminAreaViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  if (!canManageTrash(viewer.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  try {
    return NextResponse.json({ types: await listTrashTypes() });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
