import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/auth';
import { apiErrorResponse } from '@/lib/apiError';
import { listUserSetupIssues } from '@/lib/userSetupIssuesStore';

// Active internal users whose requests would route to nobody (no department
// and/or no resolvable manager) — the Employee Directory's "needs attention"
// panel. proxy.ts already gates /api/admin/:path* to admin-panel accounts;
// this list is org-wide, so it is further limited to Admin / Super Admin
// (UserAdminAuthority.adminTier) rather than clamped per department.
const ADMIN_TIER = new Set(['superadmin', 'admin']);

export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!ADMIN_TIER.has(session.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  try {
    return NextResponse.json(await listUserSetupIssues());
  } catch (error) {
    return apiErrorResponse(error);
  }
}
