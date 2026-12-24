import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { getCustomization, transitionByPlatform } from '@/lib/platform/customizationStore';
import { CUSTOMIZATION_STATUSES, CustomizationInputError, type CustomizationStatus } from '@/lib/platform/customizationRules';

// Moves a request along its lifecycle: { to, note }.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageCustomizations');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const r = isUuid(id) ? await getCustomization(id) : null;
  if (!r) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const to = body.to as CustomizationStatus;
  if (!CUSTOMIZATION_STATUSES.includes(to)) return NextResponse.json({ error: 'Unknown status.' }, { status: 400 });
  const note = typeof body.note === 'string' ? body.note.slice(0, 4000) : '';
  try {
    const updated = await transitionByPlatform(id, to, note, { type: 'platform', name: auth.viewer.email });
    await auth.audit('Customization status changed', r.organizationId, { id, number: r.number, from: r.status, to, note });
    return NextResponse.json({ request: updated });
  } catch (error) {
    if (error instanceof CustomizationInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
