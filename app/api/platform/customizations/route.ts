import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { createCustomization, listCustomizations } from '@/lib/platform/customizationStore';
import { CUSTOMIZATION_STATUSES, CustomizationInputError, parseRequestDetails, type CustomizationStatus } from '@/lib/platform/customizationRules';

// Customization requests (docs/enterprise-saas-audit.md §5.2): list, and
// create one for an organization on its behalf.

export async function GET(request: NextRequest) {
  const auth = await platformRoute(request, 'viewOrganizations');
  if (auth instanceof NextResponse) return auth;
  const params = request.nextUrl.searchParams;
  const status = params.get('status') as CustomizationStatus | null;
  const organizationId = params.get('organizationId');
  return NextResponse.json({
    requests: await listCustomizations({
      status: status && CUSTOMIZATION_STATUSES.includes(status) ? status : undefined,
      organizationId: organizationId && isUuid(organizationId) ? organizationId : undefined
    })
  });
}

export async function POST(request: NextRequest) {
  const auth = await platformRoute(request, 'manageCustomizations');
  if (auth instanceof NextResponse) return auth;
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  try {
    const organizationId = typeof body.organizationId === 'string' ? body.organizationId : '';
    if (!isUuid(organizationId)) throw new CustomizationInputError('Pick an organization.');
    const details = parseRequestDetails(body);
    const requestedBy = typeof body.requestedBy === 'string' ? body.requestedBy.trim().slice(0, 255) : '';
    const created = await createCustomization({ organizationId, details, via: 'platform', requestedBy, actor: { type: 'platform', name: auth.viewer.email } });
    await auth.audit('Customization created', organizationId, { id: created.id, number: created.number, title: created.title });
    return NextResponse.json({ request: created }, { status: 201 });
  } catch (error) {
    if (error instanceof CustomizationInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
