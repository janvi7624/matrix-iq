import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { canViewLead } from '@/lib/leadStore';
import { db, isUuid } from '@/lib/db';

// POST /api/ai/leads/[id]/reply-outcome { outcome: 'sent' | 'edited' | 'ignored' }
// Records what the salesperson did with the AI draft on the lead's current
// assessment — the signal for which replies actually get used.
const OUTCOMES = ['sent', 'edited', 'ignored'];

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const body = await request.json().catch(() => null);
  const outcome = body && OUTCOMES.includes(body.outcome) ? (body.outcome as string) : '';
  if (!outcome) return NextResponse.json({ error: 'outcome must be sent, edited or ignored' }, { status: 400 });

  try {
    if (!(await canViewLead(viewer.username, id))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const [count] = await db.LeadAiAssessment.update(
      { reply_outcome: outcome, reply_outcome_at: new Date(), reply_outcome_by_id: viewer.userId } as never,
      { where: { lead_id: id, is_current: true } as never }
    );
    if (!count) return NextResponse.json({ error: 'This lead has no AI analysis yet' }, { status: 409 });
    return NextResponse.json({ ok: true, outcome });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
