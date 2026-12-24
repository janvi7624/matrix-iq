import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext, type ViewerContext } from './viewerContext';
import { requestOrgId } from './tenant/requestOrg';
import { logPlatformAction } from './platform/store';
import { getCustomization } from './platform/customizationStore';
import type { CustomizationRecord } from './platform/customizationRules';

// Organization side of customization requests (/admin/customizations): an
// organization admin sees and acts on their OWN organization's requests only.
// The organization comes from the signed-in user, never from the request.

export interface ClientContext {
  viewer: ViewerContext;
  orgId: string;
  actor: { type: 'organization'; name: string };
  /** Leaves a line in the Platform audit log, so NANTA sees client activity. */
  audit: (action: string, details: Record<string, unknown>) => Promise<void>;
}

export async function customizationClient(request: NextRequest): Promise<ClientContext | NextResponse> {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!viewer.isPrivileged) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const orgId = await requestOrgId();
  if (!orgId) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const who = viewer.name && viewer.name !== viewer.username ? `${viewer.name} (${viewer.username})` : viewer.username;
  return {
    viewer,
    orgId,
    actor: { type: 'organization', name: who },
    audit: (action, details) => logPlatformAction({ actorId: null, actorEmail: `org user ${viewer.username}`.slice(0, 255), organizationId: orgId, action, details })
  };
}

/** This organization's request, or null (also for another organization's id). */
export async function ownCustomization(ctx: ClientContext, id: string): Promise<CustomizationRecord | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  return getCustomization(id, ctx.orgId);
}
