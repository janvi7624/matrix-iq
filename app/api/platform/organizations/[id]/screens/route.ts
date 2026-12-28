import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { getClientIp } from '@/lib/requestIp';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { findOrganization, logPlatformAction } from '@/lib/platform/store';
import { listModules } from '@/lib/platform/entitlementStore';
import { setOrgScreens } from '@/lib/moduleConfigStore';

// POST { moduleKey, screens: navKey[] } — which of a module's screens are on
// for this organization (Platform → Organizations → Modules). Only the
// module's own screens can be touched; the module itself is switched on/off
// through ../entitlements.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageOrganizations')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { id } = await params;
  const org = isUuid(id) ? await findOrganization(id) : null;
  if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (org.status === 'deleted') return NextResponse.json({ error: 'Deleted organizations are read-only.' }, { status: 409 });
  const body = (await request.json().catch(() => null)) as { moduleKey?: unknown; screens?: unknown } | null;
  const module = (await listModules()).find((m) => m.key === body?.moduleKey);
  if (!module) return NextResponse.json({ error: 'Pick a module from the Module Master.' }, { status: 400 });
  const screens = Array.isArray(body?.screens) ? body.screens.filter((s): s is string => typeof s === 'string' && module.navKeys.includes(s)) : [];
  if (module.navKeys.length && !screens.length) return NextResponse.json({ error: 'Pick at least one screen, or turn the module off instead.' }, { status: 400 });
  await setOrgScreens(id, module.navKeys, screens);
  await logPlatformAction({
    actorId: viewer.id, actorEmail: viewer.email, organizationId: id,
    action: 'Module screens set',
    details: { module: module.key, on: screens, off: module.navKeys.filter((k) => !screens.includes(k)) },
    ip: getClientIp(request)
  });
  return NextResponse.json({ ok: true });
}
