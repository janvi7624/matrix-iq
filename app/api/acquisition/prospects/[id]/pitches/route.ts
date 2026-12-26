import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/apiError';
import { isUuid } from '@/lib/db';
import { acquisitionContext } from '@/lib/acquisition/context';
import { auditProspect, deny } from '@/lib/acquisition/http';
import { runAcquisitionAi } from '@/lib/acquisition/aiRunner';
import { PITCH_SYSTEM, acceptedProducts, prospectSourceText, sanitizePitch } from '@/lib/acquisition/intelligence';
import { dataClassOf, factsOf, matchOf, researchBlock, researchOf } from '@/lib/acquisition/prospectAi';
import { acquireAiLock, activeProducts, createPitch, currentInsights, getProspect, releaseAiLock } from '@/lib/acquisition/store';

export const maxDuration = 120;
export const dynamic = 'force-dynamic';

// POST /api/acquisition/prospects/[id]/pitches
//   { mode: 'ai' }                         — generate a DRAFT from research + reviewed, accepted products
//   { mode: 'manual', subject, body }     — write a DRAFT by hand
// Every pitch starts as a draft. Nothing here sends anything: the only way a
// pitch leaves the system is a person copying approved text.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const body = await request.json().catch(() => null);
  const mode = body?.mode;
  const gate = await acquisitionContext(request, mode === 'ai' ? 'run_ai' : 'edit');
  if (!gate.ok) return deny(gate.status, gate.error);
  const { id } = await params;
  if (!isUuid(id)) return deny(404, 'Not found');
  const { org, viewer } = gate.ctx;
  try {
    const prospect = await getProspect(org, id);
    if (!prospect) return deny(404, 'Not found');
    if (prospect.status === 'converted') return deny(409, 'This prospect has already been converted.');

    if (mode === 'manual') {
      const subject = typeof body?.subject === 'string' ? body.subject.trim().slice(0, 200) : '';
      const text = typeof body?.body === 'string' ? body.body.trim().slice(0, 6000) : '';
      if (!text) return deny(400, 'The pitch text is empty.');
      const pitchId = await createPitch(org, id, { subject, body: text, origin: 'manual', aiRunId: null, userId: viewer.userId });
      await auditProspect(request, gate.ctx, id, 'Pitch draft written', { to: 'draft' });
      return NextResponse.json({ id: pitchId }, { status: 201 });
    }
    if (mode !== 'ai') return deny(400, 'mode must be ai or manual.');

    const insights = await currentInsights(org, id);
    const match = matchOf(insights.match);
    const approvedProducts = match ? acceptedProducts(match.candidates, match.review) : [];
    if (!approvedProducts.length) return deny(409, 'Review the product match and accept at least one product before generating a pitch.');
    if (!(await acquireAiLock(org, id, maxDuration + 30))) return deny(409, 'An AI step for this prospect is already running.');
    try {
      const catalogue = new Map((await activeProducts(org)).map((p) => [p.id, p]));
      const productsText = approvedProducts
        .map((p) => {
          const c = catalogue.get(p.productId);
          return `- ${p.productName}${c?.category ? ` (${c.category})` : ''}: ${c?.description || ''}\n  Why it fits (reviewed): ${p.why}`;
        })
        .join('\n');
      const out = await runAcquisitionAi({
        org, userId: viewer.userId, purpose: 'acq_pitch', dataClass: dataClassOf(prospect),
        system: PITCH_SYSTEM,
        blocks: [
          { label: 'PROSPECT', content: prospectSourceText(factsOf(prospect)), untrusted: true },
          { label: 'RESEARCH', content: researchBlock(researchOf(insights.research)), untrusted: true },
          { label: 'APPROVED PRODUCTS', content: productsText, untrusted: true }
        ],
        sanitize: sanitizePitch, maxTokens: 2000
      });
      if (!out.ok) return NextResponse.json({ error: out.reason, runId: out.runId }, { status: out.status === 'unavailable' ? 503 : 502 });
      const pitchId = await createPitch(org, id, { subject: out.data.subject, body: out.data.body, origin: 'ai', aiRunId: out.runId, userId: viewer.userId });
      await auditProspect(request, gate.ctx, id, 'AI pitch draft generated', { to: 'draft', remarks: `${out.provider}/${out.model}` });
      return NextResponse.json({ id: pitchId }, { status: 201 });
    } finally {
      await releaseAiLock(org, id);
    }
  } catch (error) {
    return apiErrorResponse(error);
  }
}
