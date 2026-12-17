import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/apiError';
import { isUuid } from '@/lib/db';
import { acquisitionContext } from '@/lib/acquisition/context';
import { auditProspect, deny } from '@/lib/acquisition/http';
import { runAcquisitionAi } from '@/lib/acquisition/aiRunner';
import { prospectSourceText } from '@/lib/acquisition/intelligence';
import { autoSystemPrompt, compactCatalogue, sanitizeAuto } from '@/lib/acquisition/autoPipeline';
import { dataClassOf, factsOf } from '@/lib/acquisition/prospectAi';
import { acquireAiLock, activeProducts, createPitch, getProspect, listPitches, releaseAiLock, saveInsight } from '@/lib/acquisition/store';

export const maxDuration = 120;
export const dynamic = 'force-dynamic';

// POST /api/acquisition/prospects/[id]/auto
//
// The automatic pipeline (lib/acquisition/autoPipeline.ts): research, score,
// product match and a pitch DRAFT from one AI call. Results are saved exactly
// where the single steps save them, so the prospect page shows them as usual.
// The pitch stays a draft: submitting it, a different approver and a person
// copying the text are all still required. Nothing is sent.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await acquisitionContext(request, 'run_ai');
  if (!gate.ok) return deny(gate.status, gate.error);
  const { id } = await params;
  if (!isUuid(id)) return deny(404, 'Not found');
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
      const products = await activeProducts(org);

      const out = await runAcquisitionAi({
        org, userId: viewer.userId, purpose: 'acq_auto', dataClass,
        system: autoSystemPrompt(products),
        blocks: [
          { label: 'PROSPECT', content: prospectText, untrusted: true },
          { label: 'PRODUCTS', content: compactCatalogue(products) || '(no active products)' }
        ],
        sanitize: sanitizeAuto(prospectText, facts, products),
        maxTokens: 3500
      });
      if (!out.ok) return NextResponse.json({ error: out.reason, runId: out.runId }, { status: out.status === 'unavailable' ? 503 : 502 });
      const r = out.data;

      await saveInsight(org, id, 'research', out.runId, dataClass, { ...r.research, sourceSnapshot: prospectText }, viewer.userId, prospect.status === 'new' ? 'researched' : null);
      let qualified: boolean | null = null;
      if (r.score) {
        qualified = r.score.qualified;
        const fresh = await getProspect(org, id);
        const canMove = fresh && ['new', 'researched', 'qualified', 'disqualified'].includes(fresh.status);
        await saveInsight(org, id, 'score', out.runId, dataClass, { ...r.score, sourceSnapshot: prospectText }, viewer.userId, canMove ? (r.score.qualified ? 'qualified' : 'disqualified') : null);
      }
      if (r.match) await saveInsight(org, id, 'match', out.runId, dataClass, { ...r.match, sourceSnapshot: prospectText }, viewer.userId, null);

      // Don't stack up drafts: an automatic re-run only adds a draft when none is open.
      let pitchId: string | null = null;
      let pitchNote = r.pitchSkipped;
      if (r.pitch) {
        const open = (await listPitches(org, id)).some((p) => p.status === 'draft' || p.status === 'submitted');
        if (open) pitchNote = 'A draft or submitted pitch already exists, so no new draft was added.';
        else pitchId = await createPitch(org, id, { subject: r.pitch.subject, body: r.pitch.body, origin: 'ai', aiRunId: out.runId, userId: viewer.userId });
      }

      await auditProspect(request, gate.ctx, id, 'Automatic AI pipeline (research, score, match, pitch draft)', {
        to: pitchId ? 'draft' : undefined,
        remarks: `${out.provider}/${out.model}; ${r.research.findings.length} findings; score ${r.score ? r.score.value : 'n/a'}; ${r.match?.candidates.length ?? 0} product(s)${pitchId ? '; pitch drafted' : `; ${pitchNote}`}`
      });
      return NextResponse.json({
        ok: true,
        score: r.score ? { value: r.score.value, band: r.score.band, qualified } : null,
        products: r.match?.candidates.map((c) => c.productName) ?? [],
        pitchId,
        note: pitchId ? '' : pitchNote,
        costUsd: out.costUsd
      });
    } finally {
      await releaseAiLock(org, id);
    }
  } catch (error) {
    return apiErrorResponse(error);
  }
}
