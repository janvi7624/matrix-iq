import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { isUuid } from '@/lib/db';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { findOrganization, logPlatformAction, setOrganizationBranding } from '@/lib/platform/store';
import { putFile, UnsupportedFileTypeError } from '@/lib/fileStorage';
import { runAsOrg } from '@/lib/tenant/context';
import { invalidateOrgBranding, getOrgBranding } from '@/lib/orgBranding';
import { ORG_LOGO_RULES, type OrgBrandingInput } from '@/lib/orgBrandingShared';

// Upload / remove an organization's logo. Stored like any upload, inside that
// organization (orgs/<id>/branding/…), and served publicly by
// /api/public/org-logo/<orgId> — the login page needs it before anyone signs in.
const MAX_BYTES = ORG_LOGO_RULES.maxBytes;
const ALLOWED = new Set(ORG_LOGO_RULES.mimeTypes);

async function guard(request: NextRequest, id: string) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  if (!platformCan(viewer, 'manageOrganizations')) return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };
  if (!isUuid(id)) return { error: NextResponse.json({ error: 'Not found' }, { status: 404 }) };
  const org = await findOrganization(id);
  if (!org) return { error: NextResponse.json({ error: 'Not found' }, { status: 404 }) };
  return { viewer, org };
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guard(request, id);
  if ('error' in g) return g.error;
  const form = await request.formData().catch(() => null);
  const file = form?.get('logo');
  if (!(file instanceof File)) return NextResponse.json({ error: 'Choose an image file.' }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: 'Logo must be 1 MB or smaller.' }, { status: 400 });
  // SVG is refused on purpose: it can carry script, and this file is served publicly.
  if (!ALLOWED.has(file.type)) return NextResponse.json({ error: 'Use a PNG, JPG or WebP image.' }, { status: 400 });
  try {
    const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const { pathname } = await runAsOrg(id, () => putFile(`uploads/branding/logo-${Date.now()}.${ext}`, file, g.viewer.email));
    const existing = ((g.org.profile as { branding?: OrgBrandingInput }).branding ?? {}) as OrgBrandingInput;
    await setOrganizationBranding(id, { ...existing, logoPath: pathname } as Record<string, unknown>);
    invalidateOrgBranding(id);
    await logPlatformAction({ actorId: g.viewer.id, actorEmail: g.viewer.email, organizationId: id, action: 'Logo uploaded', ip: getClientIp(request) });
    return NextResponse.json({ ok: true, resolved: await getOrgBranding(id) });
  } catch (error) {
    if (error instanceof UnsupportedFileTypeError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guard(request, id);
  if ('error' in g) return g.error;
  const existing = { ...(((g.org.profile as { branding?: OrgBrandingInput }).branding ?? {}) as OrgBrandingInput) };
  delete existing.logoPath;
  await setOrganizationBranding(id, existing as Record<string, unknown>);
  invalidateOrgBranding(id);
  await logPlatformAction({ actorId: g.viewer.id, actorEmail: g.viewer.email, organizationId: id, action: 'Logo removed', ip: getClientIp(request) });
  return NextResponse.json({ ok: true, resolved: await getOrgBranding(id) });
}
