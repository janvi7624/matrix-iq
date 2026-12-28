import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { getClientIp } from '@/lib/requestIp';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { findOrganization, logPlatformAction } from '@/lib/platform/store';
import { applyScreenChange, parseScreenChange } from '@/lib/platform/orgScreens';
import { EntitlementInputError } from '@/lib/entitlementRules';
import { ModuleInputError } from '@/lib/moduleCatalog';

// POST { on: screen[], off: screen[], reason, prices: { [module]: number } } —
// switches screens for this organization (Platform → Organizations → Modules).
// Needed screens and the modules behind them follow on the server
// (lib/platform/orgScreens.ts).
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageOrganizations')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { id } = await params;
  const org = isUuid(id) ? await findOrganization(id) : null;
  if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (org.status === 'deleted') return NextResponse.json({ error: 'Deleted organizations are read-only.' }, { status: 409 });
  try {
    const input = parseScreenChange(((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>);
    const change = await applyScreenChange(id, input, viewer.email);
    await logPlatformAction({
      actorId: viewer.id, actorEmail: viewer.email, organizationId: id,
      action: 'Modules changed',
      details: { ...change, prices: input.prices, reason: input.reason },
      ip: getClientIp(request)
    });
    return NextResponse.json({ ok: true, ...change });
  } catch (error) {
    if (error instanceof EntitlementInputError || error instanceof ModuleInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
