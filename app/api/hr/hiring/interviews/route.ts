import { NextRequest, NextResponse } from 'next/server';
import { hiringRoute } from '@/lib/hiring/route';
import { listInterviews } from '@/lib/hiring/interviewStore';

// Interview schedule: upcoming / past / all; "mine" = only those I am on.
export async function GET(request: NextRequest) {
  return hiringRoute(request, async ({ access }) => {
    const sp = request.nextUrl.searchParams;
    const scope = sp.get('scope') === 'past' ? 'past' : sp.get('scope') === 'all' ? 'all' : 'upcoming';
    // Interviewers only ever see their own interviews.
    const mine = access.level === 'interviewer' || sp.get('mine') === '1';
    return NextResponse.json({ interviews: await listInterviews(access, { scope, mine }) });
  });
}
