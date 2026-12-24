import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { findAttachment, getCustomization } from '@/lib/platform/customizationStore';
import { getPlatformFile, safeServeHeaders } from '@/lib/fileStorage';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string; eventId: string }> }) {
  const auth = await platformRoute(request, 'viewOrganizations');
  if (auth instanceof NextResponse) return auth;
  const { id, eventId } = await params;
  const r = isUuid(id) && isUuid(eventId) ? await getCustomization(id) : null;
  const attachment = r ? await findAttachment(id, eventId, false) : null;
  const file = r && attachment ? await getPlatformFile(r.organizationId, attachment.pathname) : null;
  if (!file) return NextResponse.json({ error: 'File not found' }, { status: 404 });
  return new NextResponse(file.blob, { headers: { ...safeServeHeaders(file.contentType, attachment!.name), 'Cache-Control': 'private, no-store' } });
}
