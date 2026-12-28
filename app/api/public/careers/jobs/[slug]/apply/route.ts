import { NextRequest, NextResponse } from 'next/server';
import { handlePublicApplication, findJobBySlug, findConnectorByPublicId } from '@/lib/hiring/publicApply';
import { corsHeaders, inHostOrg } from '@/lib/hiring/publicCareers';

export const maxDuration = 60;

// PUBLIC — a candidate applies to a job: the MatrixIQ careers page, or a
// company website's own form posting from the browser (CORS only for the
// connector's allowed origins; ?src=<connector public id>).
export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const connectorFor = async (sp: URLSearchParams) => {
    const publicId = sp.get('src') || '';
    return publicId ? findConnectorByPublicId(publicId) : null;
  };
  return handlePublicApplication(
    request,
    async () => {
      const connector = await connectorFor(request.nextUrl.searchParams);
      return { job: await findJobBySlug(slug), connector, source: connector ? 'website' : 'careers_page' };
    },
    { serverToServer: false, connectorForCors: connectorFor }
  );
}

export async function OPTIONS(request: NextRequest) {
  const publicId = request.nextUrl.searchParams.get('src') || '';
  const connector = publicId ? await inHostOrg(request, () => findConnectorByPublicId(publicId)).catch(() => null) : null;
  return new NextResponse(null, { status: 204, headers: corsHeaders(request, { write: true, connector }) });
}
