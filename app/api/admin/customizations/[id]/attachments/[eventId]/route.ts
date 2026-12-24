import { NextRequest, NextResponse } from 'next/server';
import { customizationClient, ownCustomization } from '@/lib/customizationClient';
import { findAttachment } from '@/lib/platform/customizationStore';
import { getPlatformFile, safeServeHeaders } from '@/lib/fileStorage';

// A client-visible attachment of this organization's own request. Internal
// attachments are never served here.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string; eventId: string }> }) {
  const ctx = await customizationClient(request);
  if (ctx instanceof NextResponse) return ctx;
  const { id, eventId } = await params;
  const r = await ownCustomization(ctx, id);
  const attachment = r && /^[0-9a-f-]{36}$/i.test(eventId) ? await findAttachment(id, eventId, true) : null;
  const file = attachment ? await getPlatformFile(ctx.orgId, attachment.pathname) : null;
  if (!attachment || !file) return NextResponse.json({ error: 'File not found' }, { status: 404 });
  return new NextResponse(file.blob, { headers: { ...safeServeHeaders(file.contentType, attachment.name), 'Cache-Control': 'private, no-store' } });
}
