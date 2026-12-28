import { NextRequest, NextResponse } from 'next/server';
import { hiringRoute, jsonBody } from '@/lib/hiring/route';
import { submitFeedback } from '@/lib/hiring/interviewStore';
import { notifyInterviewResponse } from '@/lib/hiring/notify';

// An interviewer approves or rejects the candidate after their round (HR may
// record it for a named interviewer). HR is alerted when the interviewer
// answers themselves.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return hiringRoute(request, async ({ access, viewer }) => {
    const { id } = await params;
    const body = await jsonBody(request);
    const result = await submitFeedback(id, { rating: body.rating, recommendation: body.recommendation, feedback: body.feedback, onBehalfOf: body.userId }, access);
    if (!result) return NextResponse.json({ error: 'Interview not found' }, { status: 404 });
    if (result.byUserId === access.userId) {
      await notifyInterviewResponse(result.applicationId, { kind: result.decision, interviewer: viewer.name || viewer.username, note: result.feedback });
    }
    return NextResponse.json({ ok: true, decision: result.decision });
  });
}
