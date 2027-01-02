import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from './auth';
import { getViewerContext, ViewerContext } from './viewerContext';
import { isTopAdmin } from './orgTopRole';

/**
 * In-route re-check for /api/admin handlers that previously trusted proxy.ts
 * alone. proxy.ts reads the signed token, which stays valid for a deactivated
 * or logged-out user until it expires; getViewerContext checks the live user
 * row (status, sessionEpoch). The role rules mirror proxy.ts exactly:
 * privileged roles reach /api/admin, and DELETE is for the organization's top admin only (lib/orgTopRole.ts).
 *
 * adminOnly: admin and superadmin only, for what a manager must not do although
 * isPrivileged lets them into /admin. The text is the refusal they see.
 *
 * departmentHead: also let a department head in, on the handlers
 * isDepartmentHeadUserArea (lib/adminAreaAccess.ts) opens to them. Read from
 * the same token claim proxy.ts uses; the user row is still checked live, and
 * the routes confine heads to their own departments (lib/userAdminScope.ts).
 */
export async function requireAdminAreaViewer(
  request: NextRequest,
  options: { topAdminOnly?: boolean; adminOnly?: string; departmentHead?: boolean } = {}
): Promise<ViewerContext | NextResponse> {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (options.topAdminOnly) {
    if (!isTopAdmin(viewer)) return NextResponse.json({ error: 'Forbidden — only the top admin can do this' }, { status: 403 });
    return viewer;
  }
  if (options.adminOnly && viewer.role !== 'admin' && viewer.role !== 'superadmin') return NextResponse.json({ error: options.adminOnly }, { status: 403 });
  if (viewer.isPrivileged) return viewer;
  if (options.departmentHead && (await getSessionFromRequest(request))?.departmentHead) return viewer;
  return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
}
