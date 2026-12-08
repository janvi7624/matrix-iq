import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { isUuid } from '@/lib/db';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { findOrganization, listPlatformAudit, logPlatformAction, setOrganizationStatus, softDeleteOrganization, updateOrganizationDetails } from '@/lib/platform/store';
import { invalidateOrgStatus } from '@/lib/tenant/orgStatus';
import { OrganizationInputError } from '@/lib/platform/createOrganization';
import { validateOrganizationDetails } from '@/lib/platform/organizationDetails';
import { invalidateOrgBranding } from '@/lib/orgBranding';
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

// Pause (status "suspended") / resume. A paused organization's people can't
// sign in, and sessions already open stop on their next request
// (lib/viewerContext.ts).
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
  if (id === NANTA_ORG_ID && status === 'suspended') return NextResponse.json({ error: 'The home organization cannot be paused.' }, { status: 400 });
  const org = await findOrganization(id);
  if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (org.status === 'deleted') return NextResponse.json({ error: 'Not found' }, { status: 404 });
  await setOrganizationStatus(id, status as 'active' | 'suspended');
  invalidateOrgStatus(id);
  await logPlatformAction({ actorId: viewer.id, actorEmail: viewer.email, organizationId: id, action: status === 'suspended' ? 'Organization paused' : 'Organization resumed', details: { from: org.status, to: status }, ip: getClientIp(request) });
  return NextResponse.json({ ok: true });
}

// "Edit organization": name, legal name, GSTIN, address and contact details.
// They also feed the organization's branding fallbacks (letterhead, display
// name), so its cached branding is dropped.
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageOrganizations')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const org = await findOrganization(id);
  if (!org || org.status === 'deleted') return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = await request.json().catch(() => null);
  try {
    const input = validateOrganizationDetails(body ?? {});
    await updateOrganizationDetails(id, {
      name: input.name,
      legalName: input.legalName || input.name,
      profile: { gstin: input.gstin, address: input.address, contactName: input.contactName, contactEmail: input.contactEmail, contactPhone: input.contactPhone }
    });
    invalidateOrgBranding(id);
    const p = org.profile || {};
    const before = { name: org.name, legalName: org.legal_name, gstin: p.gstin || '', address: p.address || '', contactName: p.contactName || '', contactEmail: p.contactEmail || '', contactPhone: p.contactPhone || '' };
    const after = { ...input, legalName: input.legalName || input.name };
    const changed = (Object.keys(after) as (keyof typeof after)[]).filter((k) => (before[k] ?? '') !== after[k]);
    await logPlatformAction({ actorId: viewer.id, actorEmail: viewer.email, organizationId: id, action: 'Organization details updated', details: { changed }, ip: getClientIp(request) });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof OrganizationInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}

// Delete (soft) — see softDeleteOrganization. The request must repeat the
// organization's name, as typed into the confirmation dialog.
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageOrganizations')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (id === NANTA_ORG_ID) return NextResponse.json({ error: 'The home organization cannot be deleted.' }, { status: 400 });
  const org = await findOrganization(id);
  if (!org || org.status === 'deleted') return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = await request.json().catch(() => null);
  const confirmName = typeof body?.confirmName === 'string' ? body.confirmName.trim() : '';
  if (confirmName.toLowerCase() !== org.name.trim().toLowerCase()) {
    return NextResponse.json({ error: 'Type the organization name exactly to confirm.' }, { status: 400 });
  }
  await softDeleteOrganization(id, viewer.email);
  invalidateOrgStatus(id);
  invalidateOrgBranding(id);
  await logPlatformAction({ actorId: viewer.id, actorEmail: viewer.email, organizationId: id, action: 'Organization deleted', details: { slug: org.slug, name: org.name, status: org.status }, ip: getClientIp(request) });
  return NextResponse.json({ ok: true });
}
