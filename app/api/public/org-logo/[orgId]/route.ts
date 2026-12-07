import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { getFile, safeServeHeaders } from '@/lib/fileStorage';
import { findOrganization } from '@/lib/platform/store';
import { runAsOrg } from '@/lib/tenant/context';
import type { OrgBrandingInput } from '@/lib/orgBrandingShared';

// An organization's logo, served without a session (its login page and the
// emails it sends need it). Looked up by organization id — never by file path —
// and only ever the logo that organization's branding points at, and only if
// it is an image.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  if (!isUuid(orgId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    const org = await findOrganization(orgId);
    const logoPath = ((org?.profile as { branding?: OrgBrandingInput } | undefined)?.branding?.logoPath) || '';
    if (!org || org.status === 'deleted' || !logoPath) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const file = await runAsOrg(orgId, () => getFile(logoPath));
    if (!file || !file.contentType.startsWith('image/') || file.contentType.includes('svg')) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    return new NextResponse(file.blob, {
      // The URL carries ?v=<hash of the stored path>, so a new logo is a new URL.
      headers: { ...safeServeHeaders(file.contentType, logoPath), 'Cache-Control': 'public, max-age=86400' }
    });
  } catch {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
}
