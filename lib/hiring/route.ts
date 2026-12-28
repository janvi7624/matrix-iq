import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext, type ViewerContext } from '../viewerContext';
import { isModuleAccessAllowed } from '../moduleConfigStore';
import { apiErrorResponse } from '../apiError';
import { HiringError, HiringNotReadyError } from './db';
import { HIRING_MODULE_KEY, resolveHiringAccess, type HiringAccess } from './access';

// Every /api/hr/hiring route goes through hiringRoute(): signed in, the
// module switched on (Module Manager / plan), and a Hiring access level
// (lib/hiring/access.ts). The handler then checks the specific right it needs.

export interface HiringContext {
  viewer: ViewerContext;
  access: HiringAccess;
}

export async function hiringRoute(request: NextRequest, handler: (ctx: HiringContext) => Promise<NextResponse>): Promise<NextResponse> {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    if (!(await isModuleAccessAllowed(HIRING_MODULE_KEY, { ...viewer }))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    const access = await resolveHiringAccess(viewer);
    if (!access) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    return await handler({ viewer, access });
  } catch (error) {
    return hiringError(error);
  }
}

export function hiringError(error: unknown): NextResponse {
  if (error instanceof HiringError) {
    const fields = (error as HiringError & { fields?: Record<string, string> }).fields;
    return NextResponse.json(fields ? { error: error.message, fields } : { error: error.message }, { status: error.status });
  }
  if (error instanceof HiringNotReadyError) return NextResponse.json({ error: error.message }, { status: 503 });
  return apiErrorResponse(error);
}

export function forbidden(message = 'You do not have permission to do this.'): NextResponse {
  return NextResponse.json({ error: message }, { status: 403 });
}

/** Interviewer-level viewers work only on their own interviews. */
export const INTERVIEWER_ONLY = 'Interviewers can only open their own interviews.';

export async function jsonBody(request: NextRequest): Promise<Record<string, unknown>> {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HiringError('Invalid request body.');
  return body as Record<string, unknown>;
}
