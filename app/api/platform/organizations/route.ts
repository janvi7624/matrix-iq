import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { listOrganizations } from '@/lib/platform/store';
import { ModulePricingError } from '@/lib/platform/modulePricing';
import { createOrganization, OrganizationInputError, validateNewOrganization } from '@/lib/platform/createOrganization';

export async function GET(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json({ organizations: await listOrganizations() });
}

export async function POST(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageOrganizations')) return NextResponse.json({ error: 'Only platform owners and admins can add organizations.' }, { status: 403 });
  const body = await request.json().catch(() => null);
  try {
    const input = validateNewOrganization(body ?? {});
    const created = await createOrganization(input, { id: viewer.id, email: viewer.email, ip: getClientIp(request) });
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    if (error instanceof OrganizationInputError || error instanceof ModulePricingError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof Error && /Username already exists/.test(error.message)) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error('[platform] create organization failed', error);
    return NextResponse.json({ error: 'Could not create the organization.' }, { status: 500 });
  }
}
