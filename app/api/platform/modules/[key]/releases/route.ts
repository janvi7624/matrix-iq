import { NextRequest, NextResponse } from 'next/server';
import { platformRoute } from '@/lib/platform/routeAuth';
import { getModule, listModuleReleases, recordModuleRelease } from '@/lib/platform/entitlementStore';
import { ModuleInputError } from '@/lib/moduleCatalog';

type Ctx = { params: Promise<{ key: string }> };

// Versioned releases of a module: a record of the reviewed code that shipped
// (never an upload). Recording one makes it the module's current version.
export async function GET(request: NextRequest, { params }: Ctx) {
  const auth = await platformRoute(request, 'viewOrganizations');
  if (auth instanceof NextResponse) return auth;
  const { key } = await params;
  if (!(await getModule(key))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ releases: await listModuleReleases(key) });
}

export async function POST(request: NextRequest, { params }: Ctx) {
  const auth = await platformRoute(request, 'manageModules');
  if (auth instanceof NextResponse) return auth;
  const { key } = await params;
  const mod = await getModule(key);
  if (!mod) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const version = typeof body.version === 'string' ? body.version.trim() : '';
  const notes = typeof body.notes === 'string' ? body.notes : '';
  try {
    await recordModuleRelease({ moduleKey: key, version, notes, customizationId: null }, auth.viewer.email);
    await auth.audit('Module release recorded', mod.ownerOrganizationId, { module: key, from: mod.version, version });
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (error) {
    if (error instanceof ModuleInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
