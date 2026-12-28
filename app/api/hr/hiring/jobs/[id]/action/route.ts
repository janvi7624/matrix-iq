import { NextRequest, NextResponse } from 'next/server';
import { hiringRoute, forbidden, jsonBody } from '@/lib/hiring/route';
import { applyJobAction, findJob } from '@/lib/hiring/jobStore';
import { JOB_STATUS_LABEL, type JobAction } from '@/lib/hiring/pipeline';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';

// Publish / pause / activate / close a job.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return hiringRoute(request, async ({ access, viewer }) => {
    if (!access.canManageJobs) return forbidden('Only HR can change a job’s status.');
    const { id } = await params;
    const { action } = await jsonBody(request);
    if (!['publish', 'pause', 'activate', 'close'].includes(String(action))) return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
    const before = await findJob(id, null);
    if (!before) return NextResponse.json({ error: 'Job not found' }, { status: 404 });
    const job = await applyJobAction(id, action as JobAction, viewer.userId);
    if (!job) return NextResponse.json({ error: 'Job not found' }, { status: 404 });
    await logAudit({ by: viewer.username, role: viewer.role, entityType: 'hiring_job', entityId: id, action: `Job ${action}: ${job.job_code} ${job.title}`, previousStatus: JOB_STATUS_LABEL[before.status], newStatus: JOB_STATUS_LABEL[job.status], ip: getClientIp(request) });
    return NextResponse.json({ job });
  });
}
