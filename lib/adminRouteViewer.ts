import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext, ViewerContext } from './viewerContext';

/**
 * In-route re-check for /api/admin handlers that previously trusted proxy.ts
 * alone. proxy.ts reads the signed token, which stays valid for a deactivated
 * or logged-out user until it expires; getViewerContext checks the live user
 * row (status, sessionEpoch). The role rules mirror proxy.ts exactly:
 * privileged roles reach /api/admin, and DELETE is superadmin-only.
 */
export async function requireAdminAreaViewer(
  request: NextRequest,
  options: { superadminOnly?: boolean } = {}
): Promise<ViewerContext | NextResponse> {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (options.superadminOnly) {
    if (viewer.role !== 'superadmin') return NextResponse.json({ error: 'Forbidden — superadmin only' }, { status: 403 });
    return viewer;
  }
  if (!viewer.isPrivileged) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  return viewer;
}
