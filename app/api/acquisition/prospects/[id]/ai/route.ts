import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/apiError';
import { isUuid } from '@/lib/db';
import { acquisitionContext } from '@/lib/acquisition/context';
import { auditProspect, deny } from '@/lib/acquisition/http';
import { runAcquisitionAi } from '@/lib/acquisition/aiRunner';
import {
  MATCH_SYSTEM,
  RESEARCH_SYSTEM,
  catalogueBlock,
  prospectSourceText,
  sanitizeMatch,
  sanitizeResearch,
  sanitizeScore,
  scoreSystemPrompt
} from '@/lib/acquisition/intelligence';
import { dataClassOf, factsOf, researchBlock, researchGroundText, researchOf } from '@/lib/acquisition/prospectAi';
import { acquireAiLock, activeProducts, currentInsights, getProspect, releaseAiLock, saveInsight } from '@/lib/acquisition/store';

export const maxDuration = 120;
export const dynamic = 'force-dynamic';

// POST /api/acquisition/prospects/[id]/ai  { kind: 'research' | 'score' | 'match' }
//
// One AI step for one prospect. A per-prospect lock (ai_lock_until) makes a
// double click a 409 instead of a second paid call. On any failure nothing is
// saved as a result: the reason is returned and shown, and the ai_runs row
// records what happened and what it cost.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await acquisitionContext(request, 'run_ai');
  if (!gate.ok) return deny(gate.status, gate.error);
  const { id } = await params;
  if (!isUuid(id)) return deny(404, 'Not found');
  const body = await request.json().catch(() => null);
  const kind = body?.kind;
  if (kind !== 'research' && kind !== 'score' && kind !== 'match') return deny(400, 'kind must be research, score or match.');

  const { org, viewer } = gate.ctx;
  try {
    const prospect = await getProspect(org, id);
    if (!prospect) return deny(404, 'Not found');
    if (prospect.status === 'converted') return deny(409, 'This prospect has already been converted to a CRM lead.');
    if (!(await acquireAiLock(org, id, maxDuration + 30))) return deny(409, 'An AI step for this prospect is already running.');

    try {
      const facts = factsOf(prospect);
      const prospectText = prospectSourceText(facts);
      const dataClass = dataClassOf(prospect);
      const insights = await currentInsights(org, id);
      const research = researchOf(insights.research);
      const prospectBlock = { label: 'PROSPECT', content: prospectText, untrusted: true };

      if (kind === 'research') {
        const out = await runAcquisitionAi({ org, userId: viewer.userId, purpose: 'acq_research', dataClass, system: RESEARCH_SYSTEM, blocks: [prospectBlock], sanitize: sanitizeResearch(prospectText), maxTokens: 2500 });
        if (!out.ok) return NextResponse.json({ error: out.reason, runId: out.runId }, { status: out.status === 'unavailable' ? 503 : 502 });
        await saveInsight(org, id, 'research', out.runId, dataClass, { ...out.data, sourceSnapshot: prospectText }, viewer.userId, prospect.status === 'new' ? 'researched' : null);
        await auditProspect(request, gate.ctx, id, 'AI research completed', { remarks: `${out.provider}/${out.model}; ${out.data.findings.length} verified findings, ${out.data.droppedUngrounded} unsupported claims dropped` });
        return NextResponse.json({ ok: true });
      }

      const products = await activeProducts(org);

      if (kind === 'score') {
        const sources = [prospectText, researchGroundText(research)];
        const out = await runAcquisitionAi({
          org, userId: viewer.userId, purpose: 'acq_scoring', dataClass,
          system: scoreSystemPrompt(products),
          blocks: [prospectBlock, { label: 'RESEARCH', content: researchBlock(research), untrusted: true }],
          sanitize: sanitizeScore(sources, facts), maxTokens: 2000
        });
        if (!out.ok) return NextResponse.json({ error: out.reason, runId: out.runId }, { status: out.status === 'unavailable' ? 503 : 502 });
        const next = out.data.qualified ? 'qualified' : 'disqualified';
        await saveInsight(org, id, 'score', out.runId, dataClass, { ...out.data, sourceSnapshot: prospectText }, viewer.userId, ['new', 'researched', 'qualified', 'disqualified'].includes(prospect.status) ? next : null);
        await auditProspect(request, gate.ctx, id, 'AI qualification score', { from: prospect.status, to: next, remarks: `score ${out.data.value} (${out.data.band})` });
        return NextResponse.json({ ok: true });
      }

      // match
      if (!products.length) return deny(422, 'Your organisation has no active products in the catalogue to match against.');
      const out = await runAcquisitionAi({
        org, userId: viewer.userId, purpose: 'acq_product_match', dataClass,
        system: MATCH_SYSTEM,
        blocks: [prospectBlock, { label: 'RESEARCH', content: researchBlock(research), untrusted: true }, { label: 'PRODUCTS', content: catalogueBlock(products) }],
        sanitize: sanitizeMatch(products, prospectText, researchGroundText(research)), maxTokens: 3000
      });
      if (!out.ok) return NextResponse.json({ error: out.reason, runId: out.runId }, { status: out.status === 'unavailable' ? 503 : 502 });
      await saveInsight(org, id, 'match', out.runId, dataClass, { ...out.data, sourceSnapshot: prospectText }, viewer.userId, null);
      await auditProspect(request, gate.ctx, id, 'AI product match proposed', { remarks: `${out.data.candidates.length} candidates; ${out.data.droppedUnknownProduct} unknown products and ${out.data.droppedUngrounded} unsupported dropped` });
      return NextResponse.json({ ok: true });
    } finally {
      await releaseAiLock(org, id);
    }
  } catch (error) {
    return apiErrorResponse(error);
  }
}
