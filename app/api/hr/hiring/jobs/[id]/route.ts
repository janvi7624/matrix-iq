import { NextRequest, NextResponse } from 'next/server';
import { hiringRoute, forbidden, INTERVIEWER_ONLY, jsonBody } from '@/lib/hiring/route';
import { findJob, updateJob, deleteJob, parseJobInput } from '@/lib/hiring/jobStore';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';

type Params = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  return hiringRoute(request, async ({ access }) => {
    if (access.level === 'interviewer') return forbidden(INTERVIEWER_ONLY);
    const { id } = await params;
    const job = await findJob(id, access);
    if (!job) return NextResponse.json({ error: 'Job not found' }, { status: 404 });
    return NextResponse.json({ job });
  });
}

export async function PATCH(request: NextRequest, { params }: Params) {
  return hiringRoute(request, async ({ access, viewer }) => {
    if (!access.canManageJobs) return forbidden('Only HR can edit jobs.');
    const { id } = await params;
    const job = await updateJob(id, parseJobInput(await jsonBody(request)), viewer.userId);
    if (!job) return NextResponse.json({ error: 'Job not found' }, { status: 404 });
    await logAudit({ by: viewer.username, role: viewer.role, entityType: 'hiring_job', entityId: job.id, action: `Job edited: ${job.job_code} ${job.title}`, previousStatus: job.status, newStatus: job.status, ip: getClientIp(request) });
    return NextResponse.json({ job });
  });
}

export async function DELETE(request: NextRequest, { params }: Params) {
  return hiringRoute(request, async ({ access, viewer }) => {
    if (!access.canManageJobs) return forbidden('Only HR can delete jobs.');
    const { id } = await params;
    const job = await findJob(id, null);
    if (!job) return NextResponse.json({ error: 'Job not found' }, { status: 404 });
    await deleteJob(id);
    await logAudit({ by: viewer.username, role: viewer.role, entityType: 'hiring_job', entityId: id, action: `Job deleted: ${job.job_code} ${job.title}`, previousStatus: job.status, newStatus: 'deleted', ip: getClientIp(request) });
    return NextResponse.json({ ok: true });
  });
}
