import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { getClientIp } from '@/lib/requestIp';
import { logAudit } from '@/lib/auditLogStore';
import { canViewLead } from '@/lib/leadStore';
import { db, isUuid } from '@/lib/db';
import { analyzeLead, staleRunCutoff } from '@/lib/ai/analyzeLead';
import { getAiSettings } from '@/lib/ai/aiSettingsStore';
import { claimRun, finishRun, sweepStaleRuns } from '@/lib/ai/aiRunStore';
import { findCurrentAssessment, hasCurrentAssessment, saveAssessment } from '@/lib/ai/assessmentStore';
import { buildConversationText, loadApprovedKnowledge } from '@/lib/ai/leadConversationStore';
import { resolveProvider } from '@/lib/ai/registry';
import { ANALYSIS_PROMPT_VERSION, analysisSystemPrompt } from '@/lib/ai/analysisPrompt';
import { listScoreRules } from '@/lib/ai/scoreRuleStore';
import { resolveLeadDepartmentId } from '@/lib/ai/leadDepartment';

// POST /api/ai/leads/[id]/analyze — change B.
//
// A thin wrapper. Every decision lives in lib/ai/analyzeLead and the helpers
// it calls, all of which are unit-tested against injected fakes; this file
// supplies the real store functions and translates the outcome into HTTP.
// Logic added here instead would be logic only exercisable against a live
// database.

/**
 * 120 seconds. The call loop's OVERALL_DEADLINE_MS (90s) is derived from this
 * number and documented against it — if this changes, that changes with it,
 * or a reasoning model's single 75s attempt stops fitting.
 */
export const maxDuration = 120;
export const dynamic = 'force-dynamic';

/** GET — the lead's saved (current) analysis, in the same shape POST returns, or null. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  try {
    if (!(await canViewLead(viewer.username, id))) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    const a = await findCurrentAssessment(id);
    if (!a) return NextResponse.json(null);
    return NextResponse.json({
      band: a.score_band,
      score: a.score_value,
      reasons: a.score_reasons,
      handoffRequired: a.handoff_required,
      handoffReason: a.handoff_reason,
      summary: a.summary,
      intent: a.intent,
      requirements: a.requirements,
      nextBestAction: a.next_best_action,
      suggestedReply: a.suggested_reply,
      citations: a.citations,
      analyzedAt: a.createdAt ?? a.created_at ?? null
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  try {
    // Reading the lead is the floor for analysing it: the panel sits on the
    // lead detail screen, so anyone who cannot open the lead has no business
    // spending money on it.
    if (!(await canViewLead(viewer.username, id))) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    const settings = await getAiSettings();

    // Resolved before anything else needs it, so the claim, the gate and the
    // knowledge pack all read one answer.
    const facts = await loadLeadFacts(id);
    if (!facts) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    // Release any lock abandoned by a killed process before trying to claim.
    // Cheap (one indexed UPDATE) and it means a crashed run does not block
    // this lead until the cron happens to come round.
    await sweepStaleRuns(staleRunCutoff(new Date(), maxDuration * 1000));

    const outcome = await analyzeLead(id, {
      settings,
      // The department is resolved once, by loadLeadFacts, and reused here.
      // Resolving it twice invited the run row and the knowledge pack to
      // disagree about which department a lead belonged to.
      claimRun: async (leadId) =>
        claimRun({
          leadId,
          departmentId: facts?.departmentId ?? null,
          triggeredById: viewer.userId,
          retentionDays: settings.retentionDays
        }),
      finishRun,
      loadLead: async () => facts,
      loadKnowledge: (departmentId) => loadApprovedKnowledge(departmentId, settings.knowledgeTokenBudget),
      loadConversation: buildConversationText,
      loadRules: listScoreRules,
      resolveProvider: () => resolveProvider(settings),
      hasCurrentAssessment,
      saveAssessment: async (input) => {
        await saveAssessment(input);
      },
      systemPrompt: analysisSystemPrompt,
      promptVersion: ANALYSIS_PROMPT_VERSION
    });

    switch (outcome.status) {
      case 'not_found':
        return NextResponse.json({ error: 'Not found' }, { status: 404 });
      case 'in_flight':
        // Change B's visible half: a second concurrent request is told so
        // rather than being allowed to pay for a duplicate analysis.
        return NextResponse.json(
          { error: 'An analysis for this lead is already running.' },
          { status: 409 }
        );
      case 'unavailable':
        // 503, not 500: nothing is broken. The feature is off for this
        // department, or no provider has a key.
        return NextResponse.json({ error: outcome.reason }, { status: 503 });
      case 'failed':
        await logAudit({
          by: viewer.username,
          role: viewer.role,
          entityType: 'lead',
          entityId: id,
          action: 'AI analysis failed',
          previousStatus: '',
          newStatus: outcome.runStatus,
          remarks: outcome.reason,
          ip: getClientIp(request)
        });
        return NextResponse.json(
          { error: 'The analysis did not complete.', runStatus: outcome.runStatus, detail: outcome.reason },
          { status: 502 }
        );
      case 'ok':
      default:
        await logAudit({
          by: viewer.username,
          role: viewer.role,
          entityType: 'lead',
          entityId: id,
          action: 'AI analysis completed',
          previousStatus: '',
          newStatus: outcome.score.band,
          remarks: outcome.handoffRequired ? `Handoff required: ${outcome.handoffReason}` : '',
          ip: getClientIp(request)
        });
        return NextResponse.json({
          band: outcome.score.band,
          score: outcome.score.value,
          reasons: outcome.score.reasons,
          handoffRequired: outcome.handoffRequired,
          handoffReason: outcome.handoffReason,
          retrievalMode: outcome.retrievalMode,
          providerSubstituted: outcome.providerSubstituted,
          summary: outcome.output.summary,
          intent: outcome.output.intent,
          requirements: outcome.output.requirements,
          nextBestAction: outcome.output.next_best_action,
          suggestedReply: outcome.output.suggested_reply,
          citations: outcome.output.citations
        });
    }
  } catch (error) {
    return apiErrorResponse(error);
  }
}

/**
 * The whitelisted lead fields, and nothing else.
 *
 * This is the only place that decides what about a customer reaches a
 * provider. Deliberately narrow: name, company, city, designation, declared
 * interests and budget. No internal notes beyond what the conversation
 * assembler selects, no owner identities, no phone or email — the model has
 * no use for a contact number and sending one is a disclosure with no upside.
 */
async function loadLeadFacts(leadId: string) {
  const row = await db.Lead.findOne({
    where: { id: leadId } as never,
    attributes: [
      'id',
      'name',
      'company',
      'city',
      'designation',
      'interests',
      'budget',
      'mobile',
      'email',
      'created_by',
      'assigned_to_id'
    ]
  });
  if (!row) return null;

  const p = row.get({ plain: true }) as Record<string, unknown>;
  const interests = Array.isArray(p.interests) ? (p.interests as string[]).join(', ') : '';
  const summaryLines = [
    p.name ? `Name: ${p.name}` : '',
    p.company ? `Company: ${p.company}` : '',
    p.designation ? `Role: ${p.designation}` : '',
    p.city ? `City: ${p.city}` : '',
    interests ? `Declared interests: ${interests}` : '',
    p.budget ? `Stated budget: ${p.budget}` : ''
  ].filter(Boolean);

  // NOT the creator's department. A Meta Lead Ads import can have no
  // creator at all, so reading it from the creator meant those leads could
  // never be analysed — and a robotics enquiry captured by a Sales rep would
  // have been analysed against Sales' knowledge. See lib/ai/leadDepartment.
  const departmentId = await resolveLeadDepartmentId({
    interests: p.interests,
    assigned_to_id: (p.assigned_to_id as string) ?? null,
    created_by: (p.created_by as string) ?? null
  });

  return {
    id: p.id as string,
    departmentId,
    summary: summaryLines.join('\n'),
    // Facts for the scoring rules, which read the row rather than the model.
    hasContact: Boolean(p.mobile || p.email)
  };
}
