import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { isUuid } from '@/lib/db';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { findOrganization, logPlatformAction, setOrganizationBranding } from '@/lib/platform/store';
import { BrandingInputError, parseBrandingInput } from '@/lib/platform/brandingInput';
import { getOrgBranding, invalidateOrgBranding } from '@/lib/orgBranding';
import type { OrgBrandingInput } from '@/lib/orgBrandingShared';

// The organization's branding: what is stored (for the editor) and what it
// resolves to (for the preview).
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const org = await findOrganization(id);
  if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const stored = ((org.profile as { branding?: OrgBrandingInput }).branding ?? {}) as OrgBrandingInput;
  return NextResponse.json({ stored, resolved: await getOrgBranding(id) });
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageOrganizations')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const org = await findOrganization(id);
  if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = await request.json().catch(() => null);
  try {
    const existing = ((org.profile as { branding?: OrgBrandingInput }).branding ?? {}) as OrgBrandingInput;
    const branding = parseBrandingInput(body ?? {}, existing.logoPath);
    await setOrganizationBranding(id, branding as Record<string, unknown>);
    invalidateOrgBranding(id);
    await logPlatformAction({ actorId: viewer.id, actorEmail: viewer.email, organizationId: id, action: 'Branding updated', details: { displayName: branding.displayName }, ip: getClientIp(request) });
    return NextResponse.json({ ok: true, resolved: await getOrgBranding(id) });
  } catch (error) {
    if (error instanceof BrandingInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
