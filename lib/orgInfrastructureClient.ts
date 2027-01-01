import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext, type ViewerContext } from './viewerContext';
import { isTopAdmin } from './orgTopRole';
import { requestOrgId } from './tenant/requestOrg';
import { logPlatformAction } from './platform/store';

// Organization side of infrastructure (/settings/infrastructure,
// docs/enterprise-saas-audit.md §15): the organization's top admin only.
// The organization comes from the signed-in session, never from the request.
// Every action leaves a line in the Platform audit log.

export interface OrgInfraContext {
  viewer: ViewerContext;
  orgId: string;
  who: string;
  audit: (action: string, details: Record<string, unknown>) => Promise<void>;
}

export async function orgInfrastructureClient(request: NextRequest): Promise<OrgInfraContext | NextResponse> {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!isTopAdmin(viewer)) return NextResponse.json({ error: 'Only the top admin can manage infrastructure.' }, { status: 403 });
  const orgId = await requestOrgId();
  if (!orgId) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const who = viewer.name && viewer.name !== viewer.username ? `${viewer.name} (${viewer.username})` : viewer.username;
  return {
    viewer,
    orgId,
    who: `org user ${who}`.slice(0, 255),
    audit: (action, details) => logPlatformAction({ actorId: null, actorEmail: `org user ${viewer.username}`.slice(0, 255), organizationId: orgId, action, details })
  };
}

/** Network actions an organization may start (each makes NANTA's server connect somewhere). */
export const ORG_NETWORK_ACTIONS = { max: 5, windowMs: 10 * 60_000 };
/** New requests (each may seal a secret in the vault). */
export const ORG_NEW_REQUESTS = { max: 10, windowMs: 60 * 60_000 };
