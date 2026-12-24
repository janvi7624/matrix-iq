import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { listModules, saveModule } from '@/lib/platform/entitlementStore';
import { ModuleInputError, parseModuleInput } from '@/lib/moduleCatalog';
import { logPlatformAction } from '@/lib/platform/store';

// Module Master (docs/enterprise-saas-audit.md §5.1): list and create modules.
export async function GET(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json({ modules: await listModules() });
}

export async function POST(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageModules')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  try {
    const existing = new Set((await listModules()).map((m) => m.key));
    const input = parseModuleInput(((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>, true, existing);
    await saveModule(input, true, viewer.email);
    await logPlatformAction({
      actorId: viewer.id, actorEmail: viewer.email, action: 'Module created', organizationId: input.ownerOrganizationId,
      details: { key: input.key, name: input.name, tier: input.tier, availability: input.availability, status: input.status }, ip: getClientIp(request)
    });
    return NextResponse.json({ ok: true, key: input.key }, { status: 201 });
  } catch (error) {
    if (error instanceof ModuleInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
