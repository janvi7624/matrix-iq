import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { isUuid } from '@/lib/db';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { findOrganization, logPlatformAction } from '@/lib/platform/store';
import { serviceEndsOn } from '@/lib/platform/serviceLifecycle';
import { parseServicePeriod, ServicePeriodError, setServicePeriod } from '@/lib/platform/servicePeriod';
import { NANTA_ORG_ID } from '@/lib/tenant/organizations';

// Renew or extend: sets the last day of an organization's trial or
// subscription. A stopped organization works again straight away.
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageOrganizations')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const org = await findOrganization(id);
  if (!org || org.status === 'deleted') return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (id === NANTA_ORG_ID) return NextResponse.json({ error: 'The home organization has no end date.' }, { status: 400 });
  if (org.status === 'suspended') return NextResponse.json({ error: 'This organization is paused. Resume it first.' }, { status: 400 });
  try {
    const input = parseServicePeriod(await request.json().catch(() => null), new Date());
    await setServicePeriod(id, input);
    await logPlatformAction({
      actorId: viewer.id, actorEmail: viewer.email, organizationId: id, action: 'Service period changed',
      details: { from: { status: org.status, endsOn: serviceEndsOn(org) }, to: input }, ip: getClientIp(request)
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof ServicePeriodError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
