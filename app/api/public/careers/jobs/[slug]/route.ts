import { NextRequest, NextResponse } from 'next/server';
import { inHostOrg, corsHeaders, publicError, publicOrigin } from '@/lib/hiring/publicCareers';
import { findJobBySlug, toPublicJob } from '@/lib/hiring/jobStore';
import { getHiringSettings } from '@/lib/hiring/settingsStore';
import { applyUrl } from '@/lib/hiring/careersFeed';
import { jobAcceptsApplications } from '@/lib/hiring/pipeline';

// PUBLIC — one job's details. Draft jobs do not exist publicly; paused or
// closed ones say they are not accepting applications.
export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const headers = { ...corsHeaders(request), 'Cache-Control': 'public, max-age=60' };
  try {
    const { slug } = await params;
    const result = await inHostOrg(request, async () => {
      const [job, settings] = await Promise.all([findJobBySlug(slug), getHiringSettings()]);
      if (!job || job.status === 'draft' || !settings.careersEnabled) return null;
      return { job: toPublicJob(job), accepting: jobAcceptsApplications(job), apply_url: applyUrl(publicOrigin(request), job.slug) };
    });
    if (!result) return NextResponse.json({ error: 'This job is not available.' }, { status: 404, headers });
    return NextResponse.json(result, { headers });
  } catch (error) {
    return publicError(error, headers);
  }
}

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(request) });
}
