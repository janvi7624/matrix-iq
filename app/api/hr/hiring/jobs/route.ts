import { NextRequest, NextResponse } from 'next/server';
import { hiringRoute, forbidden, INTERVIEWER_ONLY, jsonBody } from '@/lib/hiring/route';
import { listJobs, createJob, parseJobInput } from '@/lib/hiring/jobStore';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';

export async function GET(request: NextRequest) {
  return hiringRoute(request, async ({ access }) => {
    if (access.level === 'interviewer') return forbidden(INTERVIEWER_ONLY);
    const sp = request.nextUrl.searchParams;
    return NextResponse.json({ jobs: await listJobs(access, { status: sp.get('status') || '', q: sp.get('q') || '' }) });
  });
}

export async function POST(request: NextRequest) {
  return hiringRoute(request, async ({ access, viewer }) => {
    if (!access.canManageJobs) return forbidden('Only HR can create jobs.');
    const input = parseJobInput(await jsonBody(request));
    const job = await createJob(input, viewer.userId);
    await logAudit({ by: viewer.username, role: viewer.role, entityType: 'hiring_job', entityId: job.id, action: `Job created: ${job.job_code} ${job.title}`, previousStatus: '', newStatus: job.status, ip: getClientIp(request) });
    return NextResponse.json({ job }, { status: 201 });
  });
}
