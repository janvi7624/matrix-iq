import { NextRequest, NextResponse } from 'next/server';
import { hiringRoute } from '@/lib/hiring/route';
import { getApplicationDetail, interviewerView } from '@/lib/hiring/applicationStore';
import { listInterviewsForApplication } from '@/lib/hiring/interviewStore';
import { getHiringSettings } from '@/lib/hiring/settingsStore';

// Candidate profile: application, candidate, job, AI analysis, notes,
// interviews, status history, activity and email log — trimmed to the
// interview side for interviewer-level viewers.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return hiringRoute(request, async ({ access }) => {
    const { id } = await params;
    const detail = await getApplicationDetail(id, access);
    if (!detail) return NextResponse.json({ error: 'Candidate not found' }, { status: 404 });
    const [interviews, settings] = await Promise.all([listInterviewsForApplication(id, access), getHiringSettings()]);
    // Interviewers see only the interview side of the profile (interviewerView).
    const application = access.level === 'interviewer' ? interviewerView(detail) : detail;
    return NextResponse.json({ application, interviews, access, thresholds: settings.thresholds });
  });
}
