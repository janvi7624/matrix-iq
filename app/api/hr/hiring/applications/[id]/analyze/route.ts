import { NextRequest, NextResponse } from 'next/server';
import { hiringRoute, forbidden } from '@/lib/hiring/route';
import { findVisibleApplication } from '@/lib/hiring/applicationStore';
import { rerunAnalysis } from '@/lib/hiring/analysis';

// The AI call is bounded at 90s by lib/ai/jsonCall.ts; this leaves room for the rest.
export const maxDuration = 120;

// HR re-runs the AI analysis (after editing the job, or when the first run failed).
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return hiringRoute(request, async ({ access }) => {
    if (!access.canDecide) return forbidden('Only HR can run the AI analysis.');
    const { id } = await params;
    if (!(await findVisibleApplication(id, access))) return NextResponse.json({ error: 'Candidate not found' }, { status: 404 });
    const outcome = await rerunAnalysis(id, access.userId);
    if (outcome.status === 'not_claimed') return NextResponse.json({ error: outcome.reason }, { status: 409 });
    return NextResponse.json(outcome);
  });
}
