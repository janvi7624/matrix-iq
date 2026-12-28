import { NextRequest, NextResponse } from 'next/server';
import { inHostOrg, corsHeaders, publicError, publicOrigin } from '@/lib/hiring/publicCareers';
import { loadCareersFeed } from '@/lib/hiring/careersFeed';
import { findConnectorByPublicId, touchConnectorFeed } from '@/lib/hiring/connectorStore';

// PUBLIC (no session) — the job feed a company website reads (the embed
// widget, or the website's own code). Active jobs only, public fields only;
// readable from any origin. ?c=<connector public id> attributes the
// application links to that website connector and records the sync.
export async function GET(request: NextRequest) {
  const headers = { ...corsHeaders(request), 'Cache-Control': 'public, max-age=60' };
  try {
    const publicId = request.nextUrl.searchParams.get('c') || '';
    const feed = await inHostOrg(request, async () => {
      const connector = publicId ? await findConnectorByPublicId(publicId) : null;
      if (connector) await touchConnectorFeed(connector.id).catch(() => undefined);
      return loadCareersFeed(publicOrigin(request), connector?.public_id ?? null);
    });
    if (!feed) return NextResponse.json({ error: 'Not found' }, { status: 404, headers });
    return NextResponse.json(feed, { headers });
  } catch (error) {
    return publicError(error, headers);
  }
}

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(request) });
}
