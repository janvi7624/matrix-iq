import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { getModule, listModules, saveModule } from '@/lib/platform/entitlementStore';
import { ModuleInputError, parseModuleInput } from '@/lib/moduleCatalog';
import { logPlatformAction } from '@/lib/platform/store';

// Edit one Module Master row — including activate / deprecate / archive
// (status). The key itself never changes: plans and grants refer to it.
export async function PUT(request: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageModules')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { key } = await params;
  const before = await getModule(key);
  if (!before) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    const existing = new Set((await listModules()).map((m) => m.key));
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const input = parseModuleInput({ ...body, key }, false, existing);
    await saveModule(input, false, viewer.email);
    const changed = (Object.keys(input) as (keyof typeof input)[]).filter((k) => JSON.stringify(input[k]) !== JSON.stringify(before[k]));
    await logPlatformAction({
      actorId: viewer.id, actorEmail: viewer.email, action: 'Module updated', organizationId: input.ownerOrganizationId,
      details: { key, changed: Object.fromEntries(changed.map((k) => [k, { from: before[k], to: input[k] }])) }, ip: getClientIp(request)
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof ModuleInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
