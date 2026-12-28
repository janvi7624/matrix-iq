import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/apiError';
import { getClientIp } from '@/lib/requestIp';
import { canManageTrash, getRestoreOnlyType, getTrashType } from '@/lib/trashRules';
import { auditTrashAction, isTrashNotFound, restoreTrash } from '@/lib/trashStore';
import { requireAdminAreaViewer } from '@/lib/adminRouteViewer';

// Puts one soft-deleted record back (clears deleted_at). Audited.
export async function POST(request: NextRequest, { params }: { params: Promise<{ type: string; id: string }> }) {
  const viewer = await requireAdminAreaViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  if (!canManageTrash(viewer.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { type, id } = await params;
  const config = getTrashType(type) ?? getRestoreOnlyType(type);
  if (!config) return NextResponse.json({ error: 'Unknown record type' }, { status: 404 });

  try {
    const result = await restoreTrash(config, id);
    await auditTrashAction({ username: viewer.username, role: viewer.role, ip: getClientIp(request) }, config, 'restore', result);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (isTrashNotFound(error)) return NextResponse.json({ error: 'Record not found' }, { status: 404 });
    return apiErrorResponse(error);
  }
}
