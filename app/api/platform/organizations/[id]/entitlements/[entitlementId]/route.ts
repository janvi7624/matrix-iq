import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { getClientIp } from '@/lib/requestIp';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { logPlatformAction } from '@/lib/platform/store';
import { revokeOrgOverride } from '@/lib/platform/entitlementStore';

// Revoke one grant or restriction. The row is kept (revoked_at) for the audit trail.
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string; entitlementId: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageOrganizations')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { id, entitlementId } = await params;
  if (!isUuid(id) || !isUuid(entitlementId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const revoked = await revokeOrgOverride(id, entitlementId, viewer.email);
  if (!revoked) return NextResponse.json({ error: 'Not found or already revoked' }, { status: 404 });
  await logPlatformAction({
    actorId: viewer.id, actorEmail: viewer.email, organizationId: id,
    action: revoked.source === 'restriction' ? 'Module restriction lifted' : 'Module grant revoked',
    details: { entitlementId, module: revoked.moduleKey, source: revoked.source }, ip: getClientIp(request)
  });
  return NextResponse.json({ ok: true });
}
