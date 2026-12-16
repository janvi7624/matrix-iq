import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/auth';
import { apiErrorResponse } from '@/lib/apiError';
import { canManageTrash, getRestoreOnlyType, getTrashType, parsePaging } from '@/lib/trashRules';
import { listTrash } from '@/lib/trashStore';

// One type's soft-deleted rows, newest deletion first, paginated in SQL.
export async function GET(request: NextRequest, { params }: { params: Promise<{ type: string }> }) {
  const session = await getSessionFromRequest(request);
  if (!session || !canManageTrash(session.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { type } = await params;
  const config = getTrashType(type) ?? getRestoreOnlyType(type);
  if (!config) return NextResponse.json({ error: 'Unknown record type' }, { status: 404 });

  try {
    const search = request.nextUrl.searchParams;
    const { page, pageSize } = parsePaging(search.get('page'), search.get('pageSize'));
    return NextResponse.json(await listTrash(config, page, pageSize));
  } catch (error) {
    return apiErrorResponse(error);
  }
}
