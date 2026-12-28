import { NextRequest, NextResponse } from 'next/server';
import { handlePublicApplication } from '@/lib/hiring/publicApply';
import { findConnectorByApiKey } from '@/lib/hiring/connectorStore';
import { findJobBySlug } from '@/lib/hiring/jobStore';
import { inHostOrg } from '@/lib/hiring/publicCareers';
import { HiringError } from '@/lib/hiring/db';

export const maxDuration = 60;

// PUBLIC, API-key authenticated — a company website's SERVER submits an
// application it collected (multipart/form-data, same fields as the careers
// form plus `job` = the job's slug). Authorization: Bearer <connector API key>.
// Never call this from a browser: the key would be exposed.
export async function POST(request: NextRequest) {
  const header = request.headers.get('authorization') || '';
  const apiKey = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!apiKey) return NextResponse.json({ error: 'Missing API key (Authorization: Bearer <key>).' }, { status: 401 });
  const connector = await inHostOrg(request, () => findConnectorByApiKey(apiKey)).catch(() => null);
  if (!connector) return NextResponse.json({ error: 'Invalid or revoked API key.' }, { status: 401 });
  return handlePublicApplication(
    request,
    async (fields) => {
      const slug = typeof fields.job === 'string' ? fields.job.trim() : '';
      if (!slug) throw new HiringError('Send the job slug in the "job" field.');
      return { job: await findJobBySlug(slug), connector, source: 'website' };
    },
    { serverToServer: true }
  );
}
