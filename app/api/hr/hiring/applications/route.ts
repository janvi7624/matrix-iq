import { NextRequest, NextResponse } from 'next/server';
import { hiringRoute, forbidden, INTERVIEWER_ONLY } from '@/lib/hiring/route';
import { listApplications, type ApplicationListQuery } from '@/lib/hiring/applicationStore';
import { findJob } from '@/lib/hiring/jobStore';
import { readApplicationForm, submitApplication } from '@/lib/hiring/intake';
import { sqlOrgId } from '@/lib/tenant/scoping';
import { SOURCES, type ApplicationSource } from '@/lib/hiring/pipeline';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';

export const maxDuration = 60;

// Candidate list (search, filters, sort, paging) — scoped to the viewer.
export async function GET(request: NextRequest) {
  return hiringRoute(request, async ({ access }) => {
    if (access.level === 'interviewer') return forbidden(INTERVIEWER_ONLY);
    const sp = request.nextUrl.searchParams;
    const query: ApplicationListQuery = {
      q: sp.get('q') || '',
      jobId: sp.get('jobId') || '',
      stage: sp.get('stage') || '',
      band: sp.get('band') || '',
      source: sp.get('source') || '',
      aiStatus: sp.get('aiStatus') || '',
      from: sp.get('from') || '',
      to: sp.get('to') || '',
      sort: (sp.get('sort') as ApplicationListQuery['sort']) || 'applied_desc',
      page: Number(sp.get('page')) || 1,
      pageSize: Number(sp.get('pageSize')) || 25
    };
    return NextResponse.json(await listApplications(access, query));
  });
}

// HR adds a candidate by hand (a referral, a CV received by email): the same
// intake as the careers page, recorded as HR's action, no confirmation email.
export async function POST(request: NextRequest) {
  return hiringRoute(request, async ({ access, viewer }) => {
    if (!access.canDecide) return forbidden('Only HR can add candidates.');
    const form = await request.formData().catch(() => null);
    if (!form) return NextResponse.json({ error: 'Send the candidate as a form with the resume attached.' }, { status: 400 });
    const { fields, resume } = await readApplicationForm(form);
    const job = await findJob(String(fields.job_id || ''), null);
    const sourceRaw = String(fields.source || 'manual');
    const source: ApplicationSource = (SOURCES as readonly string[]).includes(sourceRaw) ? (sourceRaw as ApplicationSource) : 'manual';
    const { applicationId } = await submitApplication({
      orgId: await sqlOrgId('hiring manual add'),
      job,
      fields,
      resume,
      source,
      connector: null,
      ipHash: null,
      createdById: viewer.userId
    });
    await logAudit({ by: viewer.username, role: viewer.role, entityType: 'hiring_application', entityId: applicationId, action: `Candidate added to ${job?.job_code}`, previousStatus: '', newStatus: 'received', ip: getClientIp(request) });
    return NextResponse.json({ id: applicationId }, { status: 201 });
  });
}
