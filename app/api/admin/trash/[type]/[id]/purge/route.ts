import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/apiError';
import { getClientIp } from '@/lib/requestIp';
import { canManageTrash, getRestoreOnlyType, getTrashType, isConfirmed } from '@/lib/trashRules';
import { auditTrashAction, isTrashNotFound, purgeTrash } from '@/lib/trashStore';
import { requireAdminAreaViewer } from '@/lib/adminRouteViewer';

// Permanently deletes one soft-deleted record (Model.destroy({ force: true }))
// once the reference guard in lib/trashRules.ts planPurge passes. Refusals
// come back as 409 with the reason. Irreversible, so it needs
// { confirm: true } in the body and always writes an audit row.
//
// POST rather than DELETE on purpose: proxy.ts limits DELETE under
// /api/admin/* to Super Admin, and this feature is Admin + Super Admin.
export async function POST(request: NextRequest, { params }: { params: Promise<{ type: string; id: string }> }) {
  const viewer = await requireAdminAreaViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  if (!canManageTrash(viewer.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { type, id } = await params;
  const config = getTrashType(type);
  if (!config && getRestoreOnlyType(type)) {
    return NextResponse.json({ error: 'These records can be restored but never permanently deleted.' }, { status: 409 });
  }
  if (!config) return NextResponse.json({ error: 'Unknown record type' }, { status: 404 });

  const body = await request.json().catch(() => null);
  if (!isConfirmed(body)) return NextResponse.json({ error: 'Permanent deletion must be confirmed.' }, { status: 400 });

  try {
    const result = await purgeTrash(config, id);
    await auditTrashAction({ username: viewer.username, role: viewer.role, ip: getClientIp(request) }, config, 'purge', result);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (isTrashNotFound(error)) return NextResponse.json({ error: 'Record not found' }, { status: 404 });
    return apiErrorResponse(error);
  }
}
