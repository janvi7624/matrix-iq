import type { NextRequest } from 'next/server';
import { getViewerContext, type ViewerContext } from '../viewerContext';
import { requestOrgId } from '../tenant/requestOrg';
import { canAcquisition, type AcquisitionAction } from './access';

// One gate for every /api/acquisition route: a signed-in internal user (no
// partner accounts — getViewerContext's default), the action's role check,
// and the organisation taken from the SESSION, never from the request body.

export type AcqContext = { viewer: ViewerContext; org: string };

export async function acquisitionContext(
  request: NextRequest,
  action: AcquisitionAction
): Promise<{ ok: true; ctx: AcqContext } | { ok: false; status: 401 | 403; error: string }> {
  const viewer = await getViewerContext(request);
  if (!viewer) return { ok: false, status: 401, error: 'Unauthorized' };
  if (!canAcquisition(viewer.role, action)) return { ok: false, status: 403, error: 'You do not have access to this AI Client Acquisition action.' };
  const org = await requestOrgId();
  if (!org) return { ok: false, status: 401, error: 'No organisation for this session.' };
  return { ok: true, ctx: { viewer, org } };
}
