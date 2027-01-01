import { db } from '../db';
import { getAiSettings } from '../ai/aiSettingsStore';
import { resolveProvider } from '../ai/registry';
import { guardedComplete } from '../ai/providerPolicy';
import { isRateLimitMessage } from '../ai/providerFailure';
import { costUsdFor, retentionUntil } from '../ai/cost';
import type { AIDataClass, AIPromptBlock, AIResult, Sanitizer } from '../ai/types';
import { ACQ_PROMPT_VERSION } from './intelligence';

// One AI call for the acquisition module, through the EXISTING machinery:
//   - ai settings (master switch, provider, model, pricing, retention),
//   - resolveProvider (free-provider substitution only),
//   - guardedComplete (the data-class policy: real data only to approved providers),
//   - ai_runs (one row per call, cost from configured pricing — the same
//     table the AI Run Log and Platform costs already read).
// Nothing here can fabricate a result: a refusal, a missing key, a provider
// error or a reply the sanitizer rejects all come back as ok:false with the
// reason, and the caller shows that reason.

export type AcqPurpose = 'acq_research' | 'acq_scoring' | 'acq_product_match' | 'acq_pitch' | 'acq_auto';
/** Interior CAD matching runs through the same door (app/api/interior/designs/[id]/cad-match). */
export type AiRunPurpose = AcqPurpose | 'imd_cad_match';

export type AcqAiOutcome<T> =
  | { ok: true; data: T; runId: string; provider: string; model: string; costUsd: number }
  | { ok: false; status: 'unavailable' | 'failed'; reason: string; runId: string | null; rateLimited?: boolean };

/** The provider is refusing for now (free plans allow only a few calls a minute); waiting fixes it, more calls do not. */
const RATE_LIMITED = 'The AI service has reached its limit for the moment. Try again in a minute or two.';

export async function runAcquisitionAi<T>(input: {
  org: string;
  userId: string;
  purpose: AiRunPurpose;
  /** Defaults to the acquisition prompts' version. */
  promptVersion?: string;
  dataClass: AIDataClass;
  system: string;
  blocks: AIPromptBlock[];
  sanitize: Sanitizer<T>;
  maxTokens?: number;
}): Promise<AcqAiOutcome<T>> {
  const settings = await getAiSettings();
  if (!settings.enabled) {
    return { ok: false, status: 'unavailable', reason: 'AI is switched off in AI Settings. No AI result was generated.', runId: null };
  }
  const resolved = resolveProvider(settings);
  if (!resolved) {
    return { ok: false, status: 'unavailable', reason: 'No AI provider has an API key configured. No AI result was generated.', runId: null };
  }

  const run = await db.AiRun.create({
    organization_id: input.org,
    lead_id: null,
    purpose: input.purpose,
    status: 'pending',
    triggered_by_id: input.userId,
    prompt_version: input.promptVersion ?? ACQ_PROMPT_VERSION,
    retention_until: retentionUntil(new Date(), settings.retentionDays)
  } as never);
  const runId = run.get('id') as string;

  let result: AIResult<T>;
  try {
    result = await guardedComplete(
      resolved.provider,
      {
        system: input.system,
        blocks: input.blocks,
        maxTokens: Math.min(settings.maxOutputTokens, input.maxTokens ?? settings.maxOutputTokens),
        temperature: 0,
        timeoutMs: settings.timeoutMs,
        dataClass: input.dataClass
      },
      input.sanitize,
      settings
    );
  } catch (error) {
    const reason = (error instanceof Error ? error.message : String(error)).slice(0, 500);
    await db.AiRun.update({ status: 'internal_error', error_message: reason } as never, { where: { id: runId } as never });
    return { ok: false, status: 'failed', reason, runId };
  }

  const cost = costUsdFor(resolved.provider.name, result.usage, settings);
  await db.AiRun.update(
    {
      status: result.ok && result.data ? 'ok' : result.status,
      error_message: result.ok ? '' : result.errorMessage,
      provider: result.provider,
      model: result.model,
      prompt_tokens: result.usage.promptTokens,
      completion_tokens: result.usage.completionTokens,
      total_tokens: result.usage.promptTokens + result.usage.completionTokens,
      usage_unknown: result.usageUnknown,
      latency_ms: result.latencyMs,
      attempts: result.attempts,
      cost_usd: cost,
      output_json: result.ok && result.data ? (result.data as unknown as object) : {}
    } as never,
    { where: { id: runId } as never }
  );

  if (!result.ok || !result.data) {
    // jsonCall reports a refused call as "HTTP <status> …"; ai_runs above keeps that raw text.
    if (isRateLimitMessage(result.errorMessage)) return { ok: false, status: 'unavailable', reason: RATE_LIMITED, runId, rateLimited: true };
    const unavailable = result.status === 'refused' || result.status === 'no_key';
    return { ok: false, status: unavailable ? 'unavailable' : 'failed', reason: result.errorMessage || `AI call ended with status ${result.status}.`, runId };
  }
  return { ok: true, data: result.data, runId, provider: result.provider, model: result.model, costUsd: cost };
}
