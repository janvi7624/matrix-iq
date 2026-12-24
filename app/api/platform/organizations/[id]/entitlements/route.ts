import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { getClientIp } from '@/lib/requestIp';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { findOrganization, logPlatformAction } from '@/lib/platform/store';
import { addOrgOverride, listModules, listOrgOverrides, resolveOrgEntitlements } from '@/lib/platform/entitlementStore';
import { EntitlementInputError, parseOverrideInput } from '@/lib/entitlementRules';
import { ModuleInputError } from '@/lib/moduleCatalog';

// One organization's modules: what it has and why (GET), and Platform grants
// / restrictions on top of its plan (POST). Revoking: ./[entitlementId].

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'viewOrganizations')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { id } = await params;
  if (!isUuid(id) || !(await findOrganization(id))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const [resolved, overrides] = await Promise.all([resolveOrgEntitlements(id), listOrgOverrides(id)]);
  return NextResponse.json({ modules: [...resolved.values()], overrides });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageOrganizations')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { id } = await params;
  const org = isUuid(id) ? await findOrganization(id) : null;
  if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (org.status === 'deleted') return NextResponse.json({ error: 'Deleted organizations are read-only.' }, { status: 409 });
  try {
    const known = new Set((await listModules()).map((m) => m.key));
    const input = parseOverrideInput(((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>, known, new Date());
    const entitlementId = await addOrgOverride(id, input, viewer.email);
    await logPlatformAction({
      actorId: viewer.id, actorEmail: viewer.email, organizationId: id,
      action: input.source === 'restriction' ? 'Module restricted' : 'Module granted',
      details: { entitlementId, module: input.moduleKey, source: input.source, startsAt: input.startsAt, expiresAt: input.expiresAt, priceMonthly: input.priceMonthly, reason: input.reason },
      ip: getClientIp(request)
    });
    return NextResponse.json({ ok: true, id: entitlementId }, { status: 201 });
  } catch (error) {
    if (error instanceof EntitlementInputError || error instanceof ModuleInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
