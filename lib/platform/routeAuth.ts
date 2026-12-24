import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '../requestIp';
import { getPlatformViewer, platformCan, PLATFORM_PERMISSIONS, type PlatformViewer } from './viewer';
import { logPlatformAction } from './store';
import { requireStepUp } from './stepUp';

// The opening lines every Platform API route repeats: signed-in platform user
// (re-checked against the database), then a permission, then — for sensitive
// actions — a fresh step-up code (lib/platform/stepUp.ts). Returns the
// viewer, or the response to send.

export async function platformRoute(
  request: NextRequest,
  permission: keyof typeof PLATFORM_PERMISSIONS,
  options: { stepUp?: boolean } = {}
): Promise<{ viewer: PlatformViewer; audit: (action: string, organizationId: string | null, details?: Record<string, unknown>) => Promise<void> } | NextResponse> {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, permission)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  if (options.stepUp) {
    const denied = requireStepUp(request, viewer);
    if (denied) return denied;
  }
  const ip = getClientIp(request);
  return {
    viewer,
    audit: (action, organizationId, details) => logPlatformAction({ actorId: viewer.id, actorEmail: viewer.email, organizationId, action, details, ip })
  };
}
