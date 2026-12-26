import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/apiError';
import { isUuid } from '@/lib/db';
import { acquisitionContext } from '@/lib/acquisition/context';
import { auditProspect, deny } from '@/lib/acquisition/http';
import { hasContactDetail } from '@/lib/acquisition/prospectInput';
import { validateMatchReview } from '@/lib/acquisition/intelligence';
import { matchOf } from '@/lib/acquisition/prospectAi';
import { activeProducts, currentInsights, getProspect, saveMatchReview } from '@/lib/acquisition/store';

export const dynamic = 'force-dynamic';

// PUT /api/acquisition/prospects/[id]/match-review
//   { insightId, decisions: {productId: 'accepted'|'rejected'}, added: [{productId, note}], note }
// A human decides every AI recommendation and may add catalogue products the
// AI missed. Only accepted/added products can appear in a generated pitch.
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await acquisitionContext(request, 'review');
  if (!gate.ok) return deny(gate.status, gate.error);
  const { id } = await params;
  if (!isUuid(id)) return deny(404, 'Not found');
  try {
    const { org, viewer } = gate.ctx;
    const prospect = await getProspect(org, id);
    if (!prospect) return deny(404, 'Not found');
    const body = await request.json().catch(() => null);
    const insights = await currentInsights(org, id);
    const match = matchOf(insights.match);
    if (!match || !insights.match || insights.match.id !== body?.insightId) return deny(409, 'The product match changed — reload and review again.');
    const v = validateMatchReview(body, match.candidates, await activeProducts(org));
    if (!v.ok) return deny(400, v.error);
    if ([v.review.note, ...v.review.added.map((a) => a.note)].some(hasContactDetail)) return deny(400, 'Leave emails and phone numbers out of the notes.');
    const accepted = Object.values(v.review.decisions).filter((d) => d === 'accepted').length + v.review.added.length;
    if (!(await saveMatchReview(org, insights.match.id, id, v.review as unknown as Record<string, unknown>, viewer.userId, accepted))) return deny(409, 'The product match changed — reload and review again.');
    await auditProspect(request, gate.ctx, id, 'Product match reviewed', { remarks: `${accepted} product(s) accepted${v.review.added.length ? `, ${v.review.added.length} added by reviewer` : ''}` });
    return NextResponse.json({ ok: true, accepted });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
