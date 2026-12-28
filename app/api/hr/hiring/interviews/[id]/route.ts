import { NextRequest, NextResponse } from 'next/server';
import { hiringRoute, forbidden, jsonBody } from '@/lib/hiring/route';
import { parseInterviewInput, updateInterview } from '@/lib/hiring/interviewStore';
import { INTERVIEW_STATUSES, type InterviewStatus } from '@/lib/hiring/pipeline';

// Reschedule, change interviewers, or mark completed / cancelled / no-show.
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return hiringRoute(request, async ({ access }) => {
    if (!access.canDecide) return forbidden('Only HR can change interviews.');
    const { id } = await params;
    const body = await jsonBody(request);
    const status = (INTERVIEW_STATUSES as readonly string[]).includes(String(body.status)) ? (body.status as InterviewStatus) : undefined;
    const patch = body.round_name !== undefined ? { ...parseInterviewInput(body), status } : { status };
    if (!(await updateInterview(id, patch, access))) return NextResponse.json({ error: 'Interview not found' }, { status: 404 });
    return NextResponse.json({ ok: true });
  });
}
