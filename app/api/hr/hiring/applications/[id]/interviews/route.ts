import { NextRequest, NextResponse } from 'next/server';
import { hiringRoute, forbidden, jsonBody } from '@/lib/hiring/route';
import { parseInterviewInput, scheduleInterview, findInterviewForEmail, markInviteSent } from '@/lib/hiring/interviewStore';
import { applicationSummary } from '@/lib/hiring/applicationStore';
import { sendCandidateEmail, notifyInterviewers, formatIst } from '@/lib/hiring/notify';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';

// HR schedules an interview and assigns interviewers. The invitation email
// goes to the candidate only when HR ticks "Send invitation".
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return hiringRoute(request, async ({ access, viewer }) => {
    if (!access.canDecide) return forbidden('Only HR can schedule interviews.');
    const { id } = await params;
    const body = await jsonBody(request);
    const input = parseInterviewInput(body);
    const result = await scheduleInterview(id, input, access);
    const summary = await applicationSummary(id);
    if (summary) await notifyInterviewers(id, input.interviewer_ids, { candidate: summary.candidate, job_title: summary.job_title, when: formatIst(input.scheduled_at) });
    let email: { status: string; error: string } | null = null;
    if (body.sendInvite === true) {
      const iv = await findInterviewForEmail(result.id);
      if (iv) {
        email = await sendCandidateEmail(id, 'interview_invitation', { actorId: viewer.userId, message: typeof body.message === 'string' ? body.message.slice(0, 3000) : '', interview: iv });
        if (email.status === 'sent') await markInviteSent(result.id);
      }
    }
    await logAudit({ by: viewer.username, role: viewer.role, entityType: 'hiring_application', entityId: id, action: `Interview scheduled: ${input.round_name}`, previousStatus: '', newStatus: result.movedToInterview ? 'Interview' : '', ip: getClientIp(request) });
    return NextResponse.json({ ...result, email }, { status: 201 });
  });
}
