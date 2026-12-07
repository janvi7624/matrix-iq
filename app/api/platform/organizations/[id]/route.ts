import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { isUuid } from '@/lib/db';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { findOrganization, listPlatformAudit, logPlatformAction, setOrganizationStatus } from '@/lib/platform/store';
import { NANTA_ORG_ID } from '@/lib/tenant/organizations';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const org = await findOrganization(id);
  if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ organization: org, audit: await listPlatformAudit(id) });
}

// Suspend / reactivate. Phase 3 makes a suspended org read-only inside the app;
// for now it is recorded and shown.
const ALLOWED = new Set(['active', 'suspended']);

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageOrganizations')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = await request.json().catch(() => null);
  const status = typeof body?.status === 'string' ? body.status : '';
  if (!ALLOWED.has(status)) return NextResponse.json({ error: 'Status must be active or suspended.' }, { status: 400 });
  if (id === NANTA_ORG_ID && status === 'suspended') return NextResponse.json({ error: 'The home organization cannot be suspended.' }, { status: 400 });
  const org = await findOrganization(id);
  if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  await setOrganizationStatus(id, status as 'active' | 'suspended');
  await logPlatformAction({ actorId: viewer.id, actorEmail: viewer.email, organizationId: id, action: status === 'suspended' ? 'Organization suspended' : 'Organization reactivated', details: { from: org.status, to: status }, ip: getClientIp(request) });
  return NextResponse.json({ ok: true });
}
