import { AIProvider, AIResult, AiSettings } from './types';
import { buildRealLeadRequest } from './request';
import { aiEnabledForDepartment, guardedComplete } from './providerPolicy';
import { estimateTokens } from './prompt';
import {
  decideHandoff,
  scoreLead,
  type ScoreRule,
  type ScoreThresholds,
  type LeadIntent,
  type ScoreResult,
  type ExtractedField
} from '../leadScoring';

// The analysis pipeline, with every dependency injected.
//
// Shaped this way so the guarantees can be tested without a database: the
// in-flight lock, the data class, the handoff decision and the failure paths
// are all decided here, and the route is a thin wrapper that supplies real
// store functions. A route with the logic inline would be a route whose
// logic is only exercisable against a live Postgres, which this repo has no
// harness for.
//
// THE CENTRAL OBLIGATION: once claimRun() succeeds, this function owns a
// lock on that lead. Every path out of here — success, refusal, provider
// failure, or a thrown exception from any dependency — must call finishRun(),
// or the lead stays locked until the stale sweep notices, up to a whole
// maxDuration later. That is why the body after the claim is wrapped, and
// why the wrapper catches rather than rethrows.

export interface KnowledgePackEntry {
  id: string;
  title: string;
  body: string;
  token_estimate: number;
  /** Past its review_by date: still sent, but labelled. */
  stale?: boolean;
}

export interface LeadFacts {
  id: string;
  departmentId: string | null;
  /** Whitelisted, already-chosen fields. Nothing else is sent. */
  summary: string;
  hasContact: boolean;
  productInCatalogue?: boolean;
  locationServiceable?: boolean;
}

/** What the model is asked to return, after sanitizing. */
export interface AnalysisOutput {
  summary: string;
  intent: LeadIntent;
  intent_confidence: number;
  requirements: Record<string, ExtractedField>;
  suggested_owner_role: string;
  next_best_action: string;
  suggested_reply: string;
  citations: string[];
  open_questions: number;
}

export type RetrievalMode = 'full_pack' | 'fts_fallback';

export interface AnalyzeDeps {
  settings: AiSettings;
  thresholds?: ScoreThresholds;
  /**
   * Change B: claim the lead by INSERTing an ai_runs row with status
   * 'pending'. Returns claimed:false on a unique-violation against
   * ai_runs_lead_pending_uq, which is how a concurrent /analyze is detected.
   */
  claimRun(leadId: string): Promise<{ claimed: boolean; runId: string | null }>;
  /** Write the terminal status, usage, cost and output onto the run row. */
  finishRun(runId: string, patch: Record<string, unknown>): Promise<void>;
  loadLead(leadId: string): Promise<LeadFacts | null>;
  loadKnowledge(departmentId: string): Promise<{ entries: KnowledgePackEntry[]; mode: RetrievalMode }>;
  loadConversation(leadId: string): Promise<string>;
  loadRules(departmentId: string | null): Promise<ScoreRule[]>;
  resolveProvider(): { provider: AIProvider; substituted: boolean; reason: string } | null;
  /**
   * Does this lead already have a current assessment?
   *
   * Consulted only on the failure path. A failed run must not replace a
   * previous SUCCESSFUL analysis with an empty handoff shell — the panel
   * would go from showing a usable extraction to showing nothing, and the
   * salesperson would reasonably conclude the data had been lost. The
   * failure is recorded on the run row, which is where failures belong; the
   * assessment is only written when there is nothing there to preserve.
   */
  hasCurrentAssessment(leadId: string): Promise<boolean>;
  /**
   * Write the new assessment and make it current.
   *
   * MUST flip the previous row's is_current to false IN THE SAME
   * TRANSACTION. lead_ai_assessments_current_uq is a partial unique index on
   * (lead_id) WHERE is_current AND deleted_at IS NULL, so inserting a second
   * current row before clearing the first violates it — the insert fails and,
   * if that happens outside a transaction, the lead is left with a stale
   * assessment marked current and a successful run that appears to have
   * produced nothing. The index is doing its job; the store has to do its
   * half.
   */
  saveAssessment(input: Record<string, unknown>): Promise<void>;
  systemPrompt(): string;
  promptVersion: string;
}

export type AnalyzeOutcome =
  /** Another run for this lead is already in flight — the route answers 409. */
  | { status: 'in_flight' }
  | { status: 'not_found' }
  | { status: 'unavailable'; reason: string }
  | { status: 'failed'; runStatus: string; reason: string; runId: string | null }
  | {
      status: 'ok';
      runId: string | null;
      score: ScoreResult;
      handoffRequired: boolean;
      handoffReason: string;
      output: AnalysisOutput;
      retrievalMode: RetrievalMode;
      providerSubstituted: boolean;
    };

/** Clamp to a sane range so a bad config cannot produce a wild number. */
function clampConfidence(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

const VALID_INTENTS: LeadIntent[] = ['enquiry', 'price_request', 'demo_request', 'support', 'spam'];

/**
 * Whitelisting sanitizer — the real prompt-injection defence.
 *
 * Fencing untrusted text makes an injected instruction visible; this makes it
 * harmless. No amount of persuasion in a customer's message can widen the
 * returned shape, add a field, or lengthen a string past its clamp, because
 * nothing outside this function's knowledge survives it.
 */
export function sanitizeAnalysis(raw: unknown): AnalysisOutput | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;

  const intent = VALID_INTENTS.includes(o.intent as LeadIntent) ? (o.intent as LeadIntent) : '';
  if (!intent) return null;

  const requirements: Record<string, ExtractedField> = {};
  if (o.requirements && typeof o.requirements === 'object') {
    for (const [key, value] of Object.entries(o.requirements as Record<string, unknown>)) {
      if (typeof key !== 'string' || key.length > 40) continue;
      if (!value || typeof value !== 'object') continue;
      const f = value as Record<string, unknown>;
      requirements[key] = {
        value: f.value ?? null,
        confidence: clampConfidence(f.confidence),
        source_quote: typeof f.source_quote === 'string' ? f.source_quote.slice(0, 500) : ''
      };
    }
  }

  const citations = Array.isArray(o.citations)
    ? (o.citations as unknown[]).filter((c): c is string => typeof c === 'string').slice(0, 40)
    : [];

  return {
    summary: typeof o.summary === 'string' ? o.summary.slice(0, 2000) : '',
    intent,
    intent_confidence: clampConfidence(o.intent_confidence),
    requirements,
    suggested_owner_role: typeof o.suggested_owner_role === 'string' ? o.suggested_owner_role.slice(0, 40) : '',
    next_best_action: typeof o.next_best_action === 'string' ? o.next_best_action.slice(0, 1000) : '',
    suggested_reply: typeof o.suggested_reply === 'string' ? o.suggested_reply.slice(0, 4000) : '',
    citations,
    open_questions: Number.isFinite(Number(o.open_questions)) ? Math.max(0, Math.floor(Number(o.open_questions))) : 0
  };
}

/** The knowledge pack, rendered, with stale entries labelled rather than dropped. */
export function renderKnowledge(entries: KnowledgePackEntry[]): string {
  return entries
    .map((e) => {
      const header = e.stale
        ? `### [${e.id}] ${e.title} (POSSIBLY OUT OF DATE — past its review date)`
        : `### [${e.id}] ${e.title}`;
      return `${header}\n${e.body}`;
    })
    .join('\n\n');
}

/**
 * The cutoff before which a 'pending' ai_runs row is a stale lock.
 *
 * A process killed mid-call leaves its row pending and the lead locked. The
 * sweep releases anything older than the route's own maxDuration, because
 * past that point the request cannot still be running — the platform has
 * already given up on it.
 */
export function staleRunCutoff(now: Date, maxDurationMs: number): Date {
  return new Date(now.getTime() - Math.max(0, maxDurationMs));
}

/**
 * Spend from a provider call that has already happened, shared with the
 * lock-releasing catch in analyzeLead.
 *
 * A mutable carrier rather than a return value, because the whole point is
 * that the catch can read it on a path where runAnalysis never returns. Once
 * guardedComplete resolves, the tokens are spent whether or not the rest of
 * the function survives — so a throw in loadRules after a paid call must not
 * file a run with zeroes. A spend report that silently loses the expensive
 * failures is worse than no spend report, because it reads as reassurance.
 */
interface SpendCarrier {
  patch: Record<string, unknown>;
}

/** Truncated to fit ai_runs.error_message's readers, not the column (TEXT). */
function describeThrow(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 500);
}

/**
 * Analyse one lead.
 *
 * Order matters and is load-bearing:
 *
 *  1. The feature flag is checked BEFORE the claim, so a department that has
 *     not opted in costs nothing and leaves no row behind.
 *  2. CLAIM. The pending row goes in before anything expensive happens, so
 *     two concurrent requests cannot both reach the provider.
 *  3. Everything after the claim runs inside a try/catch that always
 *     finishes the run — see THE CENTRAL OBLIGATION above.
 *  4. The request is built by buildRealLeadRequest, which has no dataClass
 *     parameter, so this path cannot send anything but 'real_lead'.
 *  5. The band comes from the rules, never from the model.
 *  6. The handoff decision runs last and defaults to required.
 */
export async function analyzeLead(leadId: string, deps: AnalyzeDeps): Promise<AnalyzeOutcome> {
  const lead = await deps.loadLead(leadId);
  if (!lead) return { status: 'not_found' };

  // 1. Flag first. Checked here rather than after the claim so a disabled
  // department never writes an ai_runs row — otherwise every click on a
  // department that has not opted in would leave a 'pending' row behind,
  // and the first one would lock the lead against the day somebody does
  // enable it.
  if (!aiEnabledForDepartment(deps.settings, lead.departmentId)) {
    return {
      status: 'unavailable',
      reason: 'AI analysis is not enabled for this lead’s department.'
    };
  }

  // 2. The lock, before any spend.
  const claim = await deps.claimRun(leadId);
  if (!claim.claimed) return { status: 'in_flight' };
  const runId = claim.runId;

  // 3. From here on, the lock is ours and must always be released.
  const spend: SpendCarrier = { patch: {} };
  try {
    return await runAnalysis(leadId, lead, runId, deps, spend);
  } catch (error) {
    // Any dependency can throw: a dropped connection in loadKnowledge, a
    // constraint violation in saveAssessment, a bug in loadRules. Whatever it
    // was, the run row is still 'pending' and the lead is still locked, so
    // the catch exists to close it — and it reports 'internal_error' rather
    // than 'provider_error' because blaming the provider for our own
    // exception sends the next reader of the log to the wrong place entirely.
    const reason = describeThrow(error);
    if (runId) {
      try {
        // ...spend.patch is empty when the throw happened before the
        // provider was called, and carries the real usage when it did not.
        await deps.finishRun(runId, {
          status: 'internal_error',
          error_message: reason,
          ...spend.patch
        });
      } catch {
        // finishRun itself threw. Nothing further can be done here — the
        // stale-lock sweep is the backstop for exactly this case, which is
        // why it exists and why its cutoff is the route's maxDuration.
      }
    }
    return { status: 'failed', runStatus: 'internal_error', reason, runId };
  }
}

/** The body, extracted so the lock-releasing wrapper above stays legible. */
async function runAnalysis(
  leadId: string,
  lead: LeadFacts,
  runId: string | null,
  deps: AnalyzeDeps,
  spend: SpendCarrier
): Promise<AnalyzeOutcome> {
  const finishFailed = async (runStatus: string, reason: string, extra: Record<string, unknown> = {}) => {
    if (runId) await deps.finishRun(runId, { status: runStatus, error_message: reason, ...extra });
  };

  /**
   * Record a failure without destroying what is already there.
   *
   * Item 3: a previous successful assessment survives a later failure. The
   * run row carries the failure; the assessment is only written when the
   * lead has none, so the panel shows "a human is needed" on a first-time
   * failure and keeps the usable extraction on a repeat one.
   */
  const writeHandoffAssessmentIfNone = async (provider: string, model: string) => {
    if (await deps.hasCurrentAssessment(leadId)) return false;
    const handoff = decideHandoff({ intent: '', citations: [], runFailed: true });
    await deps.saveAssessment({
      lead_id: leadId,
      ai_run_id: runId,
      department_id: lead.departmentId,
      handoff_required: handoff.required,
      handoff_reason: handoff.reason,
      provider,
      model,
      prompt_version: deps.promptVersion,
      is_current: true
    });
    return true;
  };

  const resolved = deps.resolveProvider();
  if (!resolved) {
    // Not an error worth alarming a salesperson with — the feature simply
    // has no provider configured.
    const reason = 'No AI provider has an API key configured.';
    await finishFailed('no_key', reason);
    await writeHandoffAssessmentIfNone('', '');
    return { status: 'unavailable', reason };
  }

  const departmentId = lead.departmentId || '';
  const knowledge = departmentId
    ? await deps.loadKnowledge(departmentId)
    : { entries: [] as KnowledgePackEntry[], mode: 'full_pack' as RetrievalMode };
  const conversation = await deps.loadConversation(leadId);
  const knowledgeText = renderKnowledge(knowledge.entries);

  // 4. No dataClass parameter exists here. This cannot send a fixture.
  const request = buildRealLeadRequest({
    system: deps.systemPrompt(),
    knowledge: knowledgeText,
    leadSummary: lead.summary,
    conversation,
    settings: deps.settings
  });

  const result: AIResult<AnalysisOutput> = await guardedComplete(
    resolved.provider,
    request,
    sanitizeAnalysis,
    deps.settings
  );

  // Published to the carrier immediately, so every later throw reports it.
  spend.patch = {
    provider: result.provider,
    model: result.model,
    prompt_version: deps.promptVersion,
    prompt_tokens: result.usage.promptTokens,
    completion_tokens: result.usage.completionTokens,
    total_tokens: result.usage.promptTokens + result.usage.completionTokens,
    usage_unknown: result.usageUnknown,
    latency_ms: result.latencyMs,
    attempts: result.attempts,
    retrieval_mode: knowledge.mode,
    knowledge_entry_count: knowledge.entries.length,
    estimated_prompt_tokens: estimateTokens(knowledgeText) + estimateTokens(conversation)
  };
  const runPatch = spend.patch;

  if (!result.ok || !result.data) {
    await finishFailed(result.status, result.errorMessage, runPatch);
    await writeHandoffAssessmentIfNone(result.provider, result.model);
    return { status: 'failed', runStatus: result.status, reason: result.errorMessage, runId };
  }

  const output = result.data;

  // 5. The rules decide the band. The model only supplied the fields.
  const rules = await deps.loadRules(lead.departmentId);
  const score = scoreLead(
    rules,
    {
      intent: output.intent,
      intentConfidence: output.intent_confidence,
      requirements: output.requirements,
      lead: {
        hasContact: lead.hasContact,
        productInCatalogue: lead.productInCatalogue,
        locationServiceable: lead.locationServiceable
      }
    },
    deps.thresholds
  );

  // 6. Handoff last, defaulting to required. Carries the #10 spam rule.
  const spamRule = rules.find((r) => r.signal === 'intent' && String(r.comparand) === 'spam');
  const handoff = decideHandoff({
    intent: output.intent,
    intentConfidence: output.intent_confidence,
    spamConfidenceFloor: spamRule?.min_confidence,
    citations: output.citations,
    openQuestions: output.open_questions
  });

  // ITEM 3 — ORDER MATTERS. The assessment is written BEFORE the run is
  // marked 'ok', so the lock is held until the lead actually has a current
  // assessment. The other order has a window: finishRun releases the lock,
  // then saveAssessment throws, and the lead is left with a successful run
  // row and no assessment — a state the panel reads as "analysed, nothing to
  // show", and which a re-analyse would be free to race against. Written
  // this way, a throw from saveAssessment reaches the catch in analyzeLead,
  // which closes the run as 'internal_error' WITH the spend (item 2), and
  // the lead is correctly left looking un-analysed rather than wrongly
  // looking done.
  await deps.saveAssessment({
    lead_id: leadId,
    ai_run_id: runId,
    department_id: lead.departmentId,
    summary: output.summary,
    requirements: output.requirements,
    intent: output.intent,
    intent_confidence: output.intent_confidence,
    suggested_owner_role: output.suggested_owner_role,
    next_best_action: output.next_best_action,
    suggested_reply: output.suggested_reply,
    citations: output.citations,
    handoff_required: handoff.required,
    handoff_reason: handoff.reason,
    score_band: score.band,
    score_value: score.value,
    score_reasons: score.reasons,
    provider: result.provider,
    model: result.model,
    prompt_version: deps.promptVersion,
    is_current: true
  });

  if (runId) await deps.finishRun(runId, { status: 'ok', error_message: '', output_json: output, ...runPatch });

  return {
    status: 'ok',
    runId,
    score,
    handoffRequired: handoff.required,
    handoffReason: handoff.reason,
    output,
    retrievalMode: knowledge.mode,
    providerSubstituted: resolved.substituted
  };
}
