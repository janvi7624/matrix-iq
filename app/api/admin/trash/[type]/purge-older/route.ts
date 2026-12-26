import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/apiError';
import { getClientIp } from '@/lib/requestIp';
import { TRASH_MAX_DAYS, canManageTrash, getRestoreOnlyType, getTrashType, isConfirmed, parseOlderThanDays } from '@/lib/trashRules';
import { auditTrashBulk, purgeTrashOlderThan } from '@/lib/trashStore';
import { requireAdminAreaViewer } from '@/lib/adminRouteViewer';

// "Empty the trash" for one type: permanently deletes every row deleted more
// than `days` days ago. Each row goes through the same guard as a single
// purge, in its own transaction — a row that is still referenced is skipped
// and reported, never forced. Works through a bounded batch per request
// (`more: true` means run it again). Body: { days, confirm: true }.
export async function POST(request: NextRequest, { params }: { params: Promise<{ type: string }> }) {
  const viewer = await requireAdminAreaViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  if (!canManageTrash(viewer.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { type } = await params;
  const config = getTrashType(type);
  if (!config && getRestoreOnlyType(type)) {
    return NextResponse.json({ error: 'These records can be restored but never permanently deleted.' }, { status: 409 });
  }
  if (!config) return NextResponse.json({ error: 'Unknown record type' }, { status: 404 });

  const body = await request.json().catch(() => null);
  if (!isConfirmed(body)) return NextResponse.json({ error: 'Permanent deletion must be confirmed.' }, { status: 400 });
  const days = parseOlderThanDays(body?.days);
  if (days === null) return NextResponse.json({ error: `Days must be a whole number from 0 to ${TRASH_MAX_DAYS}.` }, { status: 400 });

  try {
    const result = await purgeTrashOlderThan(config, days);
    await auditTrashBulk(
      { username: viewer.username, role: viewer.role, ip: getClientIp(request) },
      config,
      result.purged,
      `Bulk purge: deleted more than ${days} day(s) ago.`
    );
    return NextResponse.json({ ok: true, days, ...result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
