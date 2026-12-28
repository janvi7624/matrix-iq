import { NextRequest, NextResponse } from 'next/server';
import { hiringRoute, jsonBody } from '@/lib/hiring/route';
import { dismissReschedule, requestReschedule } from '@/lib/hiring/interviewStore';
import { notifyInterviewResponse } from '@/lib/hiring/notify';

// POST: an interviewer asks HR to move the interview (suggested time + reason).
// DELETE: HR declines a request without moving the interview ({ userId }).
// HR moves the interview itself through PATCH /interviews/<id>, which also
// clears every open request.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return hiringRoute(request, async ({ access, viewer }) => {
    const { id } = await params;
    const body = await jsonBody(request);
    const result = await requestReschedule(id, { proposed_at: body.proposed_at, note: body.note }, access);
    if (!result) return NextResponse.json({ error: 'Interview not found' }, { status: 404 });
    await notifyInterviewResponse(result.applicationId, { kind: 'reschedule', interviewer: viewer.name || viewer.username, note: result.note, proposedAt: result.proposedAt });
    return NextResponse.json({ ok: true });
  });
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return hiringRoute(request, async ({ access }) => {
    const { id } = await params;
    const body = await jsonBody(request);
    if (!(await dismissReschedule(id, body.userId, access))) return NextResponse.json({ error: 'Interview not found' }, { status: 404 });
    return NextResponse.json({ ok: true });
  });
}
