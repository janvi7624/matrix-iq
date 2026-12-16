import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext, type ViewerContext } from './viewerContext';
import { apiErrorResponse } from './apiError';
import { isModuleAccessAllowed } from './moduleConfigStore';
import { sqlOrgId } from './tenant/scoping';
import { resolveAssetAccess, ASSET_MODULE_KEY, type AssetAccess } from './assetAccess';
import { AssetConflictError, AssetForbiddenError, AssetsUnavailableError, type RecordFilters } from './assetStore';
import { ASSET_STATUSES, isUuidLike } from './assetShared';

// Shared front door for every /api/hr/assets route: signed in, the module is
// switched on in Module Manager, and the viewer is an admin, the HR Manager or
// a named asset handler. Returns the context, or the response to send instead.

export interface AssetRouteContext {
  viewer: ViewerContext;
  access: AssetAccess;
  org: string;
}

export async function assetRouteContext(request: NextRequest): Promise<AssetRouteContext | NextResponse> {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await isModuleAccessAllowed(ASSET_MODULE_KEY, viewer))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const access = await resolveAssetAccess(viewer);
  if (!access) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  return { viewer, access, org: await sqlOrgId('assets') };
}

export function assetErrorResponse(error: unknown): NextResponse {
  if (error instanceof AssetsUnavailableError) return NextResponse.json({ error: error.message }, { status: 503 });
  if (error instanceof AssetForbiddenError) return NextResponse.json({ error: error.message }, { status: 403 });
  if (error instanceof AssetConflictError) return NextResponse.json({ error: error.message }, { status: 409 });
  return apiErrorResponse(error);
}

/** Report / list filters from the query string — shared by the list and the Excel export so they always match. */
export function parseRecordFilters(params: URLSearchParams): RecordFilters {
  const date = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
  const status = params.get('status');
  const employeeId = params.get('employeeId');
  return {
    employeeId: isUuidLike(employeeId) ? employeeId : undefined,
    status: status === 'current' || (ASSET_STATUSES as readonly string[]).includes(status ?? '') ? (status as RecordFilters['status']) : undefined,
    assetDepartment: params.get('assetDepartment')?.trim().slice(0, 60) || undefined,
    department: params.get('department')?.trim().slice(0, 120) || undefined,
    from: date(params.get('from')),
    to: date(params.get('to')),
    q: params.get('q')?.trim().slice(0, 100) || undefined
  };
}

export const forbidden =(message = 'Forbidden') => NextResponse.json({ error: message }, { status: 403 });
export const badRequest = (message: string) => NextResponse.json({ error: message }, { status: 400 });
