import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { getCustomization, linkModule, publishModule, registerModule } from '@/lib/platform/customizationStore';
import { CustomizationInputError } from '@/lib/platform/customizationRules';

// The module behind a customization:
//   { action: 'register', key }            new draft custom module for this organization
//   { action: 'link', key }                an existing module (own, shared or platform-wide)
//   { action: 'publish', version?, notes? } record the release and grant it to this organization
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageModules');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const r = isUuid(id) ? await getCustomization(id) : null;
  if (!r) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const actor = { type: 'platform' as const, name: auth.viewer.email };
  const key = typeof body.key === 'string' ? body.key.trim() : '';
  try {
    if (body.action === 'register') {
      await registerModule(id, key, actor);
      await auth.audit('Custom module registered', r.organizationId, { id, number: r.number, module: key });
      return NextResponse.json({ ok: true }, { status: 201 });
    }
    if (body.action === 'link') {
      await linkModule(id, key, actor);
      await auth.audit('Customization linked to module', r.organizationId, { id, number: r.number, module: key });
      return NextResponse.json({ ok: true });
    }
    if (body.action === 'publish') {
      const version = typeof body.version === 'string' ? body.version.trim() : '';
      const notes = typeof body.notes === 'string' ? body.notes : '';
      const result = await publishModule(id, version ? { version, notes } : null, actor);
      await auth.audit('Custom module published', r.organizationId, { id, number: r.number, module: r.moduleKey, version, granted: result.granted });
      return NextResponse.json(result);
    }
    return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  } catch (error) {
    if (error instanceof CustomizationInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
