import { NextRequest, NextResponse } from 'next/server';
import { hiringRoute, forbidden } from '@/lib/hiring/route';
import { findInterviewForEmail, markInviteSent } from '@/lib/hiring/interviewStore';
import { findVisibleApplication } from '@/lib/hiring/applicationStore';
import { sendCandidateEmail } from '@/lib/hiring/notify';

// HR sends (or re-sends, after a reschedule) the interview invitation.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return hiringRoute(request, async ({ access, viewer }) => {
    if (!access.canDecide) return forbidden('Only HR can email candidates.');
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const iv = await findInterviewForEmail(id);
    if (!iv || !(await findVisibleApplication(iv.application_id, access))) return NextResponse.json({ error: 'Interview not found' }, { status: 404 });
    const email = await sendCandidateEmail(iv.application_id, 'interview_invitation', { actorId: viewer.userId, message: typeof body?.message === 'string' ? body.message.slice(0, 3000) : '', interview: iv });
    if (email.status === 'sent') await markInviteSent(id);
    return NextResponse.json({ email });
  });
}
